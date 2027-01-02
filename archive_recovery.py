#!/usr/bin/env python3
"""
KÜPÜR — Smart Archive & Article Recovery Engine.
5-stage ethical article recovery pipeline (ZERO paywall/CAPTCHA bypass):
  Stage 1: Original source (existing extractor + SSRF/redirect check)
  Stage 2: Internet Archive Wayback Machine (CDX API -> newest valid 200 snapshot + match check)
  Stage 3: archive.today / archive.is (terms-compliant check; immediately skips on 403/429/CAPTCHA)
  Stage 4: Publisher RSS / open-access full content fallback
  Stage 5: Honest partial/unavailable result with original link
Includes persistent TTL cache (.cache_archive.json) & in-flight request deduplication.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import re
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

from fetcher import (
    ROOT_DIR,
    _ArticleTextParser,
    decode_bytes,
    extract_article_text,
    fetch_url,
    is_safe_public_url,
    unescape_html_deep,
)

ARCHIVE_CACHE_PATH = ROOT_DIR / ".cache_archive.json"
TTL_FULL_SEC = 7 * 24 * 3600       # 7 days for complete recovered articles
TTL_PARTIAL_SEC = 24 * 3600        # 24 hours for partial content
TTL_FAILED_SEC = 30 * 60           # 30 minutes for failed lookups (allows newly archived snapshots)

_CACHE_LOCK = threading.Lock()
_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_EVENTS: dict[str, threading.Event] = {}
_INFLIGHT_RESULTS: dict[str, dict[str, Any]] = {}

_PAYWALL_STUB_RE = re.compile(
    r"(subscribe to continue|already a subscriber|already have an account|sign in to read|log in to continue|create a free account|register for free|this article is for subscribers|unlock this article|continue reading with|try unlimited access|unlimited access to|digital subscription|standard digital|print \+ digital|unlock the editor.?s digest|explore more offers|become a subscriber|keep reading|read the full story|for full access|subscription required|abone olarak okuyun|okumaya devam etmek için|üye girişi yapın|for \$\d+|per month for|cancel anytime|manage cookies|accept all cookies)",
    re.IGNORECASE,
)
_PAYWALL_HTML_MARKER_RE = re.compile(
    r"(barrier-wrapper|paywall-barrier|o-banner--marketing|ft-subscription|subscribe to unlock|subscribe to continue reading|already a subscriber|unlock this article|try unlimited access|register to continue reading|regwall|metered-paywall|piano-offer|tp-modal|\"isAccessibleForFree\"\s*:\s*(?:false|\"false\"))",
    re.IGNORECASE,
)
_TRUNCATION_TAIL_RE = re.compile(
    r"(?:\.\.\.|…|\[\.\.\.\]|\[…\]|\bread more\b|\bcontinue reading\b|\bdevamını oku\b|\bhaberin devamı\b)\s*[.!?»›↗]*\s*$",
    re.IGNORECASE,
)
_CAPTCHA_RE = re.compile(
    r"(captcha|cf-challenge|checking your browser|are you a robot|human verification|just a moment|recaptcha|hcaptcha)",
    re.IGNORECASE,
)

SOURCE_LABELS = {
    "original": "Orijinal Kaynak",
    "wayback": "Wayback Archive",
    "archive_today": "Archive.today",
    "rss_open": "Alternatif Açık Erişim",
    "partial": "Kısmi İçerik",
    "unavailable": "Erişim Sağlanamadı",
}


def _url_key(url: str) -> str:
    return "v2:" + hashlib.sha1(url.strip().encode("utf-8"), usedforsecurity=False).hexdigest()[:20]


def _content_hash(paragraphs: list[str]) -> str:
    joined = "\n".join(p.strip() for p in paragraphs if p.strip())
    if not joined:
        return ""
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:24]


def _load_archive_cache() -> dict[str, dict[str, Any]]:
    with _CACHE_LOCK:
        if ARCHIVE_CACHE_PATH.exists():
            try:
                data = json.loads(ARCHIVE_CACHE_PATH.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
            except Exception:
                pass
    return {}


def _save_archive_cache(cache: dict[str, dict[str, Any]], max_entries: int = 1200) -> None:
    with _CACHE_LOCK:
        try:
            if len(cache) > max_entries:
                ordered = sorted(cache.items(), key=lambda kv: float(kv[1].get("checkedAt", 0)))
                cache = dict(ordered[-max_entries:])
            tmp = ARCHIVE_CACHE_PATH.with_suffix(".tmp")
            tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
            tmp.replace(ARCHIVE_CACHE_PATH)
        except Exception:
            pass


def _is_cache_fresh(entry: dict[str, Any], now: float) -> bool:
    checked = float(entry.get("checkedAt") or 0)
    status = str(entry.get("status") or "unavailable")
    if status == "full":
        return (now - checked) < TTL_FULL_SEC
    if status == "partial":
        return (now - checked) < TTL_PARTIAL_SEC
    return (now - checked) < TTL_FAILED_SEC


def _is_substantive_article(paragraphs: list[str], html_hint: str = "") -> bool:
    if not paragraphs:
        return False
    clean = [p for p in paragraphs if not _PAYWALL_STUB_RE.search(p)]
    if not clean:
        return False
    total_chars = sum(len(p) for p in clean)
    last_para = clean[-1].strip()
    if _TRUNCATION_TAIL_RE.search(last_para) and total_chars < 1500:
        return False
    has_paywall_marker = bool(html_hint and _PAYWALL_HTML_MARKER_RE.search(html_hint))
    if has_paywall_marker:
        # Paywall-gated pages frequently leak 1-3 lead paragraphs before the barrier;
        # require substantial full-article depth before claiming "full".
        return len(clean) >= 6 and total_chars >= 1800
    return (len(clean) >= 4 and total_chars >= 900) or (len(clean) >= 3 and total_chars >= 1100)


def _tokenize_title(text: str) -> set[str]:
    words = re.findall(r"[a-zA-ZçğıöşüÇĞİÖŞÜ0-9]{4,}", (text or "").lower())
    stop = {"that", "this", "with", "from", "have", "will", "about", "after", "over", "into", "their", "what", "için", "olan", "olarak", "daha", "sonra", "hakkında"}
    return {w for w in words if w not in stop}


def _matches_expected_article(expected_title: str, page_title: str, paragraphs: list[str], original_url: str, fetched_url: str) -> bool:
    """Prevent wrong-article mismatches when reading archive snapshots."""
    if not expected_title:
        return True
    exp_tokens = _tokenize_title(expected_title)
    if len(exp_tokens) < 2:
        return True
    cand_text = f"{page_title} {' '.join(paragraphs[:2])}"
    cand_tokens = _tokenize_title(cand_text)
    overlap = len(exp_tokens & cand_tokens)
    if overlap >= max(1, min(2, len(exp_tokens) // 2)):
        return True
    # Also accept if URL path slug shares key tokens
    orig_path = urllib.parse.urlparse(original_url).path.lower().strip("/")
    fetched_path = urllib.parse.urlparse(fetched_url).path.lower()
    if orig_path and len(orig_path) > 12 and orig_path in fetched_path:
        return True
    return False


def _format_wayback_ts(ts14: str) -> str:
    if len(ts14) >= 14 and ts14[:14].isdigit():
        try:
            dt = datetime.datetime.strptime(ts14[:14], "%Y%m%d%H%M%S").replace(tzinfo=datetime.timezone.utc)
            return dt.isoformat().replace("+00:00", "Z")
        except Exception:
            pass
    return ""


def _parse_html_blocks(html_text: str) -> tuple[str, str, list[str]]:
    parser = _ArticleTextParser()
    parser.feed(html_text)
    parser._flush_current()
    blocks = parser.article_blocks if len(parser.article_blocks) >= 2 else parser.all_blocks
    cleaned: list[str] = []
    for b in blocks:
        if _PAYWALL_STUB_RE.search(b):
            continue
        if not cleaned or cleaned[-1] != b:
            cleaned.append(b)
    return unescape_html_deep(parser.og_title), parser.og_image, cleaned[:45]


def _stage1_original(url: str, expected_title: str) -> dict[str, Any] | None:
    try:
        res = extract_article_text(url)
        paras = [p for p in (res.get("paragraphs") or []) if not _PAYWALL_STUB_RE.search(p)]
        if _is_substantive_article(paras):
            return {
                "ok": True,
                "status": "full",
                "sourceType": "original",
                "sourceLabel": SOURCE_LABELS["original"],
                "originalUrl": url,
                "archiveUrl": "",
                "archivedAt": "",
                "title": res.get("title") or expected_title,
                "image": res.get("image") or "",
                "paragraphs": paras,
            }
        if paras:
            return {
                "ok": True,
                "status": "partial",
                "sourceType": "original",
                "sourceLabel": SOURCE_LABELS["partial"],
                "originalUrl": url,
                "archiveUrl": "",
                "archivedAt": "",
                "title": res.get("title") or expected_title,
                "image": res.get("image") or "",
                "paragraphs": paras,
            }
    except Exception:
        pass
    return None


def _stage2_wayback(url: str, expected_title: str) -> dict[str, Any] | None:
    cdx_url = (
        "https://web.archive.org/cdx/search/cdx?"
        + urllib.parse.urlencode(
            {
                "url": url,
                "output": "json",
                "fl": "timestamp,original,statuscode,mimetype",
                "filter": ["statuscode:200", "mimetype:text/html"],
                "collapse": "timestamp:6",
                "limit": "-5",
            },
            doseq=True,
        )
    )
    try:
        raw, ctype, _ = fetch_url(cdx_url, timeout=6, max_bytes=128 * 1024)
        rows = json.loads(decode_bytes(raw, ctype))
        if not isinstance(rows, list) or len(rows) < 2:
            return None
        # Newest snapshot first
        snapshots = list(reversed(rows[1:]))
    except Exception:
        return None

    for row in snapshots[:3]:
        if not isinstance(row, list) or len(row) < 2:
            continue
        ts, orig = str(row[0]), str(row[1])
        if not ts.isdigit() or not orig.startswith(("http://", "https://")):
            continue
        snap_raw_url = f"https://web.archive.org/web/{ts}id_/{orig}"
        snap_view_url = f"https://web.archive.org/web/{ts}/{orig}"
        try:
            raw_html, ctype, final_url = fetch_url(snap_raw_url, timeout=8, max_bytes=2 * 1024 * 1024)
            html_text = decode_bytes(raw_html, ctype)
            if _CAPTCHA_RE.search(html_text[:4000]):
                continue
            pg_title, pg_img, paras = _parse_html_blocks(html_text)
            if not paras:
                continue
            if not _matches_expected_article(expected_title, pg_title, paras, url, final_url):
                continue
            is_full = _is_substantive_article(paras, html_text)
            return {
                "ok": True,
                "status": "full" if is_full else "partial",
                "sourceType": "wayback" if is_full else "partial",
                "sourceLabel": SOURCE_LABELS["wayback"] if is_full else SOURCE_LABELS["partial"],
                "originalUrl": url,
                "archiveUrl": snap_view_url,
                "archivedAt": _format_wayback_ts(ts),
                "title": pg_title or expected_title,
                "image": pg_img,
                "paragraphs": paras,
            }
        except Exception:
            continue
    return None


def _stage3_archive_today(url: str, expected_title: str) -> dict[str, Any] | None:
    """Terms-compliant availability check on archive.today; never forces or bypasses CAPTCHA/blocks."""
    probe_url = f"https://archive.today/newest/{urllib.parse.quote(url, safe=':/?&=%')}"
    try:
        raw_html, ctype, final_url = fetch_url(probe_url, timeout=5, max_bytes=1024 * 1024)
        html_text = decode_bytes(raw_html, ctype)
        if _CAPTCHA_RE.search(html_text[:5000]):
            return None
        pg_title, pg_img, paras = _parse_html_blocks(html_text)
        if not paras:
            return None
        if not _matches_expected_article(expected_title, pg_title, paras, url, final_url):
            return None
        is_full = _is_substantive_article(paras, html_text)
        return {
            "ok": True,
            "status": "full" if is_full else "partial",
            "sourceType": "archive_today" if is_full else "partial",
            "sourceLabel": SOURCE_LABELS["archive_today"] if is_full else SOURCE_LABELS["partial"],
            "originalUrl": url,
            "archiveUrl": final_url,
            "archivedAt": "",
            "title": pg_title or expected_title,
            "image": pg_img,
            "paragraphs": paras,
        }
    except Exception:
        return None


def _stage4_rss_open(url: str, expected_title: str, rss_content: str, rss_summary: str) -> dict[str, Any] | None:
    text = (rss_content or "").strip()
    if len(text) < 120:
        text = (rss_summary or "").strip()
    if not text:
        return None
    paras = [p.strip() for p in re.split(r"\n+", text) if len(p.strip()) >= 28 and not _PAYWALL_STUB_RE.search(p)]
    if not paras:
        return None
    is_full = _is_substantive_article(paras)
    return {
        "ok": True,
        "status": "full" if is_full else "partial",
        "sourceType": "rss_open" if is_full else "partial",
        "sourceLabel": SOURCE_LABELS["rss_open"] if is_full else SOURCE_LABELS["partial"],
        "originalUrl": url,
        "archiveUrl": "",
        "archivedAt": "",
        "title": expected_title,
        "image": "",
        "paragraphs": paras[:45],
    }


def recover_article(
    url: str,
    expected_title: str = "",
    rss_content: str = "",
    rss_summary: str = "",
    force: bool = False,
) -> dict[str, Any]:
    """
    Recover full readable article paragraphs via the 5-stage pipeline with TTL caching & dedup.
    """
    clean_url = str(url or "").strip()
    if not is_safe_public_url(clean_url):
        return {
            "ok": False,
            "status": "unavailable",
            "sourceType": "unavailable",
            "sourceLabel": SOURCE_LABELS["unavailable"],
            "originalUrl": clean_url,
            "archiveUrl": "",
            "archivedAt": "",
            "paragraphs": [],
            "message": "Geçersiz veya güvenlik politikasınca izin verilmeyen adres.",
        }

    key = _url_key(clean_url)
    now = time.time()

    if not force:
        cache = _load_archive_cache()
        cached = cache.get(key)
        if cached and _is_cache_fresh(cached, now):
            return {**cached, "fromCache": True}

    # Deduplicate concurrent recovery requests for the same URL
    with _INFLIGHT_LOCK:
        existing_evt = _INFLIGHT_EVENTS.get(key)
        if existing_evt is None:
            evt = threading.Event()
            _INFLIGHT_EVENTS[key] = evt
            is_owner = True
        else:
            evt = existing_evt
            is_owner = False

    if not is_owner:
        evt.wait(timeout=18)
        with _INFLIGHT_LOCK:
            shared = _INFLIGHT_RESULTS.get(key)
        if shared:
            return dict(shared)

    try:
        partial_best: dict[str, Any] | None = None

        # Stage 1: Original Source
        st1 = _stage1_original(clean_url, expected_title)
        if st1 and st1["status"] == "full":
            result = st1
        else:
            if st1:
                partial_best = st1

            # Stage 2: Wayback Machine (CDX API)
            st2 = _stage2_wayback(clean_url, expected_title)
            if st2 and st2["status"] == "full":
                result = st2
            else:
                if st2 and not partial_best:
                    partial_best = st2

                # Stage 3: archive.today (terms-compliant, immediate skip on block)
                st3 = _stage3_archive_today(clean_url, expected_title)
                if st3 and st3["status"] == "full":
                    result = st3
                else:
                    if st3 and not partial_best:
                        partial_best = st3

                    # Stage 4: Publisher RSS / Open-Access Fallback
                    st4 = _stage4_rss_open(clean_url, expected_title, rss_content, rss_summary)
                    if st4 and st4["status"] == "full":
                        result = st4
                    elif partial_best:
                        result = partial_best
                    elif st4:
                        result = st4
                    else:
                        # Stage 5: Honest Unavailable Result
                        result = {
                            "ok": False,
                            "status": "unavailable",
                            "sourceType": "unavailable",
                            "sourceLabel": SOURCE_LABELS["unavailable"],
                            "originalUrl": clean_url,
                            "archiveUrl": "",
                            "archivedAt": "",
                            "title": expected_title,
                            "image": "",
                            "paragraphs": [],
                            "message": "Tam metne erişilemedi (abonelik kısıtı veya geçici erişim engeli). Orijinal siteden açabilirsiniz.",
                        }

        result["checkedAt"] = now
        result["contentHash"] = _content_hash(result.get("paragraphs") or [])
        result["fromCache"] = False

        cache = _load_archive_cache()
        cache[key] = result
        _save_archive_cache(cache)

        with _INFLIGHT_LOCK:
            _INFLIGHT_RESULTS[key] = result
        return dict(result)
    finally:
        with _INFLIGHT_LOCK:
            ev = _INFLIGHT_EVENTS.pop(key, None)
            if ev is not None:
                ev.set()
