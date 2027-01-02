#!/usr/bin/env python3
"""
KÜPÜR - Zero-dependency RSS / Atom / RDF / YouTube feed aggregator,
automatic og:image photo enricher, Turkish translator, and article extractor.
Pure Python 3.10+ standard library (Windows, Linux, GitHub Actions).
"""

from __future__ import annotations

import concurrent.futures
import datetime
import email.utils
import gzip
import hashlib
import html
import ipaddress
import json
import re
import socket
import ssl
import threading
import urllib.error
import urllib.parse
import urllib.request
try:
    from defusedxml import ElementTree as ET  # type: ignore[import-not-found]
except ImportError:
    import xml.etree.ElementTree as ET  # nosec B405 # nosemgrep: python.lang.security.use-defused-xml.use-defused-xml
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

ROOT_DIR = Path(__file__).resolve().parent
IMAGE_CACHE_PATH = ROOT_DIR / ".cache_images.json"
TR_CACHE_PATH = ROOT_DIR / ".cache_translations.json"

DEFAULT_TIMEOUT = 12
MAX_ITEMS_PER_SOURCE = 25


def _make_ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context()


def is_safe_public_url(url: str) -> bool:
    """Validate that URL uses http(s) and does not resolve to localhost/private/link-local IPs (SSRF guard)."""
    try:
        parsed = urllib.parse.urlsplit(str(url or "").strip())
    except Exception:
        return False
    if parsed.scheme.lower() not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified)
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme.lower() == "https" else 80), type=socket.SOCK_STREAM)
        if not infos:
            return False
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
                return False
        return True
    except Exception:
        return False


def _encode_url_for_urllib(url: str) -> str:
    """Percent-encode non-ASCII UTF-8 characters (e.g. Turkish chars in DW/local URLs) cleanly."""
    p = urllib.parse.urlsplit(url.strip())
    path = urllib.parse.quote(p.path, safe="/:@!$&'()*+,;=-._~%")
    query = urllib.parse.quote(p.query, safe="/?:@!$&'()*+,;=-._~%")
    return urllib.parse.urlunsplit((p.scheme, p.netloc, path, query, ""))


def fetch_url(
    url: str,
    timeout: int = DEFAULT_TIMEOUT,
    max_bytes: int = 5 * 1024 * 1024,
    extra_headers: dict[str, str] | None = None,
) -> tuple[bytes, str, str]:
    """Fetch URL bytes with strict TLS verification, SSRF guard, UTF-8 path encoding, and gzip support."""
    if not is_safe_public_url(url):
        raise ValueError("Güvenli olmayan veya iç ağ adresi engellendi")
    encoded_url = _encode_url_for_urllib(url)
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": (
            "text/html,application/xhtml+xml,application/xml;q=0.9,"
            "application/rss+xml,application/atom+xml,image/avif,image/webp,*/*;q=0.8"
        ),
        "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Upgrade-Insecure-Requests": "1",
    }
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(encoded_url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout, context=_make_ssl_context()) as resp:  # nosec B310
        final_url = resp.geturl()
        if final_url != encoded_url and not is_safe_public_url(final_url):
            raise ValueError("Yönlendirilen hedef adres güvenlik politikasınca engellendi")
        data = resp.read(max_bytes)
        if data[:2] == b"\x1f\x8b" or "gzip" in (resp.headers.get("Content-Encoding") or "").lower():
            try:
                data = gzip.decompress(data)
            except Exception:
                pass
        ctype = resp.headers.get("Content-Type", "")
        return data, ctype, final_url


def decode_bytes(raw: bytes, content_type: str = "") -> str:
    m = re.search(r"charset=([^\s;]+)", content_type, re.IGNORECASE)
    encodings = []
    if m:
        encodings.append(m.group(1).strip("\"'"))
    head = raw[:256].decode("ascii", errors="ignore")
    xm = re.search(r'encoding=["\']([^"\']+)["\']', head, re.IGNORECASE)
    if xm:
        encodings.append(xm.group(1))
    encodings.extend(["utf-8-sig", "utf-8", "windows-1254", "iso-8859-9", "latin-1"])
    for enc in encodings:
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode("utf-8", errors="replace")


def unescape_html_deep(text: str) -> str:
    """Decode single- or double-encoded HTML entities (including hex &#x27;, &nbsp;, &rsquo;) cleanly."""
    if not text:
        return ""
    s = text
    for _ in range(3):
        unesc = html.unescape(s)
        if unesc == s:
            break
        s = unesc
    s = s.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    return s


def clean_translation_text(text: str) -> str:
    """Normalize translated Turkish text so no HTML entities or awkward punctuation spacing remain."""
    if not text:
        return ""
    s = unescape_html_deep(text)
    # Fix stray spaces before punctuation introduced by machine translation
    s = re.sub(r"\s+([,.;:!?])", r"\1", s)
    # Fix stray spaces around Turkish apostrophe suffixes (e.g. "Küba 'nın" -> "Küba'nın")
    s = re.sub(r"([A-Za-zÇĞİÖŞÜçğıöşü])\s*['’]\s*(nın|nin|nun|nün|ın|in|un|ün|da|de|ta|te|dan|den|tan|ten|ya|ye|yı|yi|yu|yü|a|e|ı|i|u|ü|la|le)\b", r"\1'\2", s)
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def strip_html(text: str) -> str:
    if not text:
        return ""
    text = re.sub(r"<(script|style|noscript)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"</(p|div|li|h[1-6]|blockquote)>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = unescape_html_deep(text)
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    text = re.sub(r"\s*The post\b.*?appeared first on\b.*?(?:\.|$)", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"\s*Devamını oku\s*[\.…]*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*\[\s*…\s*\]\s*$", "…", text)
    return text.strip()


def upgrade_image_url(url: str) -> str:
    """Upgrade known low-resolution RSS thumbnail URLs to high-resolution CDN variants."""
    if not url:
        return ""
    u = url.strip()
    # Artı Gerçek / Turkish CMS rcman tiny thumbs (150x84 -> 1280x720)
    u = re.sub(r"/rcman/Cw\d{2,3}h\d{2,3}[^/]*/", "/rcman/Cw1280h720q95gc/", u)
    # Gazete Oksijen & Halk TV tiny thumbs (/2/150/84/ -> /2/1280/720/)
    u = re.sub(r"/2/(?:150|200|240|300|320)/(?:84|112|135|169|180)/", "/2/1280/720/", u)
    # BBC World & BBC Türkçe (240px -> 976px HD)
    if "ichef.bbci.co.uk/" in u:
        u = re.sub(r"/(?:240|320|480)/", "/976/", u)
    # Democracy Now! (w320 -> full_hd 1920x1080)
    if "democracynow.org/images/" in u:
        u = re.sub(r"/w(?:160|240|320|480)/", "/full_hd/", u)
    # The Guardian (width=140/460/700 -> width=1200)
    if "i.guim.co.uk/" in u:
        u = re.sub(r"width=\d+", "width=1200", u)
    # YouTube thumbnails (hqdefault 480x360 letterboxed -> maxresdefault 1280x720 HD)
    if "ytimg.com/vi/" in u:
        u = re.sub(r"/(?:hqdefault|mqdefault|default)\.jpg", "/maxresdefault.jpg", u)
    # WordPress small crop suffixes (-300x200.jpg -> .jpg)
    if "/wp-content/uploads/" in u:
        u = re.sub(r"-(?:150|200|240|300|320|360|400|480)x\d+(\.(?:jpe?g|png|webp))(?=$|\?)", r"\1", u, flags=re.IGNORECASE)
    return u


def _is_low_res_image_url(url: str) -> bool:
    if not url:
        return True
    low = url.lower()
    return any(
        tok in low
        for tok in (
            "/styles/480x270/",
            "/styles/300x",
            "/cw150h",
            "/2/150/84/",
            "/240/",
            "/w320/",
            "150x150",
            "300x200",
            "300x169",
        )
    )


def _is_valid_photo_url(url: str) -> bool:
    if not url or url.startswith("data:"):
        return False
    low = url.lower()
    if any(
        bad in low
        for bad in (
            "pixel",
            "tracker",
            "1x1",
            "spacer",
            "avatar",
            "emoji",
            "gravatar",
            "s.w.org",
            "favicon",
            "apple-touch-icon",
            "sprite",
            ".svg",
        )
    ):
        return False
    return url.startswith(("http://", "https://"))


def extract_first_image_from_html(markup: str, base_url: str = "") -> str:
    if not markup:
        return ""
    for m in re.finditer(
        r'<img[^>]+(?:src|data-src|data-lazy-src|data-original)=["\']([^"\']+)["\']',
        markup,
        re.IGNORECASE,
    ):
        src = html.unescape(m.group(1).strip())
        if base_url and src.startswith("/"):
            src = urllib.parse.urljoin(base_url, src)
        if _is_valid_photo_url(src):
            return src
    return ""


def extract_og_image_from_head(head_html: str, base_url: str) -> str:
    """Extract og:image / twitter:image / image_src from HTML head markup."""
    patterns = (
        r'<meta[^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["\']',
        r'<link[^>]+rel=["\']image_src["\'][^>]+href=["\']([^"\']+)["\']',
    )
    for pat in patterns:
        m = re.search(pat, head_html, re.IGNORECASE)
        if m:
            url = html.unescape(m.group(1).strip())
            if url.startswith("//"):
                url = "https:" + url
            elif url.startswith("/"):
                url = urllib.parse.urljoin(base_url, url)
            if _is_valid_photo_url(url):
                return url
    return ""


def parse_date_to_iso(date_str: str) -> tuple[str, float]:
    if not date_str:
        return "", 0.0
    s = date_str.strip()

    try:
        dt = email.utils.parsedate_to_datetime(s)
        if dt is not None:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            dt_utc = dt.astimezone(datetime.timezone.utc)
            return dt_utc.isoformat().replace("+00:00", "Z"), dt_utc.timestamp()
    except Exception:
        pass

    iso_try = s.replace("Z", "+00:00")
    try:
        dt = datetime.datetime.fromisoformat(iso_try)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        dt_utc = dt.astimezone(datetime.timezone.utc)
        return dt_utc.isoformat().replace("+00:00", "Z"), dt_utc.timestamp()
    except Exception:
        pass

    for fmt in (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
        "%d.%m.%Y %H:%M:%S",
        "%d.%m.%Y %H:%M",
        "%d.%m.%Y",
        "%d/%m/%Y %H:%M",
    ):
        try:
            dt = datetime.datetime.strptime(s[:19], fmt).replace(tzinfo=datetime.timezone.utc)
            return dt.isoformat().replace("+00:00", "Z"), dt.timestamp()
        except Exception:
            continue

    return "", 0.0


def _local_name(tag: str) -> str:
    if "}" in tag:
        return tag.rsplit("}", 1)[1].lower()
    return tag.lower()


def _child_text(elem: ET.Element, *names: str) -> str:
    wanted = {n.lower() for n in names}
    for child in elem:
        if _local_name(child.tag) in wanted:
            txt = "".join(child.itertext()).strip()
            if txt:
                return txt
    return ""


def _extract_media_image(elem: ET.Element, base_url: str = "") -> str:
    best_url = ""
    best_width = -1
    for child in elem.iter():
        lname = _local_name(child.tag)
        if lname in ("content", "thumbnail", "enclosure"):
            url = (child.attrib.get("url") or child.attrib.get("href") or "").strip()
            mtype = child.attrib.get("type", "").lower()
            medium = child.attrib.get("medium", "").lower()
            if url and (
                lname == "thumbnail"
                or "image" in mtype
                or medium == "image"
                or re.search(r"\.(jpe?g|png|webp)(\?|$)", url, re.IGNORECASE)
            ):
                if base_url and url.startswith("/"):
                    url = urllib.parse.urljoin(base_url, url)
                url = html.unescape(url)
                if _is_valid_photo_url(url):
                    try:
                        w = int(child.attrib.get("width", "0") or "0")
                    except ValueError:
                        w = 0
                    if w > best_width or not best_url:
                        best_width = w
                        best_url = url
        elif lname == "image":
            txt = (child.text or "").strip()
            if _is_valid_photo_url(txt) and not best_url:
                best_url = txt
            for sub in child:
                if _local_name(sub.tag) == "url" and sub.text and _is_valid_photo_url(sub.text.strip()) and not best_url:
                    best_url = sub.text.strip()
    return best_url


def _clean_xml(xml_text: str) -> str:
    idx = xml_text.find("<")
    if idx > 0:
        xml_text = xml_text[idx:]
    # Strip DOCTYPE and ENTITY declarations to block XXE / XML entity expansion bombs
    xml_text = re.sub(r"<!DOCTYPE\b[^>\[]*(?:\[[\s\S]*?\])?\s*>", "", xml_text, flags=re.IGNORECASE)
    xml_text = re.sub(r"<!ENTITY\b[^>]*>", "", xml_text, flags=re.IGNORECASE)
    xml_text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", xml_text)
    xml_text = re.sub(r"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)", "&amp;", xml_text)
    return xml_text


def _extract_tag_regex(block: str, tag: str) -> str:
    m = re.search(rf"<{tag}(?:\s[^>]*)?>(.*?)</{tag}>", block, re.IGNORECASE | re.DOTALL)
    if not m:
        return ""
    val = m.group(1).strip()
    if val.startswith("<![CDATA[") and val.endswith("]]>"):
        val = val[9:-3]
    return val.strip()


def _parse_feed_fallback_regex(xml_text: str, source: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    site_url = source.get("siteUrl", "") or source.get("url", "")
    for m in re.finditer(r"<item\b[^>]*>(.*?)</item>", xml_text, re.IGNORECASE | re.DOTALL):
        if len(items) >= MAX_ITEMS_PER_SOURCE:
            break
        block = m.group(1)
        title = strip_html(_extract_tag_regex(block, "title"))
        link = strip_html(_extract_tag_regex(block, "link"))
        if not link:
            guid = strip_html(_extract_tag_regex(block, "guid"))
            if guid.startswith("http"):
                link = guid
        if not title or not link:
            continue
        desc_raw = _extract_tag_regex(block, "description")
        enc_raw = _extract_tag_regex(block, "content:encoded")
        best_html = enc_raw if len(enc_raw) > len(desc_raw) else desc_raw
        summary_full = strip_html(desc_raw or enc_raw)
        summary = summary_full[:280].rsplit(" ", 1)[0] + ("…" if len(summary_full) > 280 else "") if len(summary_full) > 280 else summary_full
        body_text = strip_html(enc_raw) if len(strip_html(enc_raw)) > len(summary_full) else summary_full
        pub_raw = _extract_tag_regex(block, "pubDate") or _extract_tag_regex(block, "dc:date")
        published_at, ts = parse_date_to_iso(pub_raw)
        author = strip_html(_extract_tag_regex(block, "dc:creator") or _extract_tag_regex(block, "author"))[:80]

        image = ""
        em = re.search(r'<(?:media:content|media:thumbnail|enclosure)\b[^>]*url=["\']([^"\']+)["\']', block, re.IGNORECASE)
        if em:
            cand = html.unescape(em.group(1).strip())
            if _is_valid_photo_url(cand):
                image = cand
        if not image:
            image = extract_first_image_from_html(best_html, site_url)

        item_id = hashlib.sha1(f"{source['id']}:{link}".encode("utf-8"), usedforsecurity=False).hexdigest()[:14]
        items.append(
            {
                "id": item_id,
                "title": title,
                "link": link,
                "summary": summary,
                "content": body_text[:4000] if len(body_text) > len(summary) + 40 else "",
                "image": image,
                "publishedAt": published_at,
                "timestamp": ts,
                "author": author,
                "categories": [],
                "sourceId": source["id"],
                "sourceName": source.get("shortName") or source["name"],
                "sourceFullName": source["name"],
                "sourceTag": source.get("tag", ""),
                "tab": source["tab"],
                "lang": source.get("lang", "tr"),
            }
        )
    return items


def _youtube_thumb_from_link(link: str) -> str:
    if "youtube.com/watch?v=" in link:
        vid = link.split("watch?v=", 1)[1].split("&", 1)[0]
        if vid:
            return f"https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"
    if "youtube.com/shorts/" in link:
        vid = link.split("/shorts/", 1)[1].split("?", 1)[0].split("/", 1)[0]
        if vid:
            return f"https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"
    return ""


def parse_feed_xml(xml_text: str, source: dict[str, Any]) -> list[dict[str, Any]]:
    cleaned = _clean_xml(xml_text)
    try:
        root = ET.fromstring(cleaned)  # nosec B314
    except ET.ParseError:
        return _parse_feed_fallback_regex(cleaned, source)

    root_name = _local_name(root.tag)
    entries: list[ET.Element] = []
    if root_name == "rss":
        channel = next((ch for ch in root if _local_name(ch.tag) == "channel"), None)
        if channel is not None:
            entries = [c for c in channel if _local_name(c.tag) == "item"]
    elif root_name == "feed":
        entries = [c for c in root if _local_name(c.tag) == "entry"]
    elif root_name == "rdf":
        entries = [c for c in root if _local_name(c.tag) == "item"]
    else:
        entries = [e for e in root.iter() if _local_name(e.tag) in ("item", "entry")]

    items: list[dict[str, Any]] = []
    site_url = source.get("siteUrl", "") or source.get("url", "")
    is_gnews = "news.google.com/rss" in (source.get("url", "") or "")

    for entry in entries[:MAX_ITEMS_PER_SOURCE]:
        title = strip_html(_child_text(entry, "title"))
        if not title:
            continue

        link = ""
        for ch in entry:
            if _local_name(ch.tag) == "link":
                href = ch.attrib.get("href", "").strip()
                rel = ch.attrib.get("rel", "alternate").lower()
                if href and rel in ("alternate", ""):
                    link = href
                    break
                elif ch.text and ch.text.strip():
                    link = ch.text.strip()
                    break
        if not link:
            guid = _child_text(entry, "guid", "id")
            if guid.startswith("http"):
                link = guid
        if not link:
            continue

        content_encoded = _child_text(entry, "encoded", "content")
        description_raw = _child_text(entry, "description", "summary")
        best_html = content_encoded if len(content_encoded) > len(description_raw) else description_raw
        summary_full = strip_html(description_raw or content_encoded)

        if is_gnews:
            origin_pub = _child_text(entry, "source")
            if origin_pub and title.endswith(f" - {origin_pub}"):
                title = title[: -len(f" - {origin_pub}")].strip()
            if origin_pub:
                summary_full = (
                    f"{origin_pub} üzerinden basın yansıması."
                    if (not summary_full or summary_full.lower().startswith(title[:25].lower()))
                    else summary_full
                )

        summary = (
            summary_full[:280].rsplit(" ", 1)[0] + ("…" if len(summary_full) > 280 else "")
            if len(summary_full) > 280
            else summary_full
        )
        body_text = strip_html(content_encoded) if len(strip_html(content_encoded)) > len(summary_full) else summary_full

        raw_date = _child_text(entry, "pubdate", "published", "updated", "date")
        published_at, ts = parse_date_to_iso(raw_date)

        author = strip_html(_child_text(entry, "creator", "author", "source"))[:80]

        image = _extract_media_image(entry, site_url)
        if not image:
            image = extract_first_image_from_html(best_html, site_url)
        if not image and description_raw != best_html:
            image = extract_first_image_from_html(description_raw, site_url)
        if not image:
            image = _youtube_thumb_from_link(link)
        image = upgrade_image_url(image)

        cats = []
        for ch in entry:
            if _local_name(ch.tag) == "category":
                c = (ch.attrib.get("term") or ch.text or "").strip()
                if c and c not in cats and len(c) < 35:
                    cats.append(c)

        item_id = hashlib.sha1(f"{source['id']}:{link}".encode("utf-8"), usedforsecurity=False).hexdigest()[:14]
        items.append(
            {
                "id": item_id,
                "title": title,
                "link": link,
                "summary": summary,
                "content": body_text[:4000] if len(body_text) > len(summary) + 40 else "",
                "image": image,
                "publishedAt": published_at,
                "timestamp": ts,
                "author": author,
                "categories": cats[:3],
                "sourceId": source["id"],
                "sourceName": source.get("shortName") or source["name"],
                "sourceFullName": source["name"],
                "sourceTag": source.get("tag", ""),
                "tab": source["tab"],
                "lang": source.get("lang", "tr"),
            }
        )

    return items


def resolve_youtube_feed_url(handle: str) -> str:
    clean = handle.lstrip("@")
    page_url = f"https://www.youtube.com/@{clean}"
    try:
        raw, ctype, _ = fetch_url(page_url, timeout=10)
        text = decode_bytes(raw, ctype)
        for pat in (
            r'"channelId":"(UC[a-zA-Z0-9_-]{22})"',
            r'"externalId":"(UC[a-zA-Z0-9_-]{22})"',
            r"channel_id=(UC[a-zA-Z0-9_-]{22})",
        ):
            m = re.search(pat, text)
            if m:
                return f"https://www.youtube.com/feeds/videos.xml?channel_id={m.group(1)}"
    except Exception:
        pass
    return ""


def _parse_resmi_gazete_html(html_text: str, source: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse daily legislation/decree entries directly from resmigazete.gov.tr homepage."""
    items: list[dict[str, Any]] = []
    now_dt = datetime.datetime.now(datetime.timezone.utc)
    now_iso = now_dt.isoformat().replace("+00:00", "Z")
    base_ts = now_dt.timestamp()
    seen_links: set[str] = set()

    for idx, m in enumerate(
        re.finditer(r'<a[^>]+href=["\']([^"\']*eskiler/[^"\']+)["\'][^>]*>(.*?)</a>', html_text, re.IGNORECASE | re.DOTALL)
    ):
        href = unescape_html_deep(m.group(1).strip())
        if href.startswith("/"):
            href = "https://www.resmigazete.gov.tr" + href
        elif not href.startswith("http"):
            href = "https://www.resmigazete.gov.tr/" + href.lstrip("/")
        if href in seen_links:
            continue
        title = strip_html(m.group(2)).lstrip("–—- ").strip()
        if not title or len(title) < 12 or title.lower().startswith("pdf görüntüle"):
            continue
        seen_links.add(href)
        item_id = hashlib.sha1(f"{source['id']}:{href}".encode("utf-8"), usedforsecurity=False).hexdigest()[:14]
        items.append(
            {
                "id": item_id,
                "title": title,
                "link": href,
                "summary": "T.C. Resmî Gazete günlük sayı içeriği — kararın tam metnini görmek için açabilirsiniz.",
                "content": "",
                "image": "",
                "publishedAt": now_iso,
                "timestamp": base_ts - idx,
                "author": "T.C. Resmî Gazete",
                "categories": ["Mevzuat"],
                "sourceId": source["id"],
                "sourceName": source.get("shortName") or source["name"],
                "sourceFullName": source["name"],
                "sourceTag": source.get("tag", "Mevzuat & Karar"),
                "tab": source["tab"],
                "lang": "tr",
            }
        )
        if len(items) >= MAX_ITEMS_PER_SOURCE:
            break
    return items


def _extract_host(url: str) -> str:
    try:
        h = (urllib.parse.urlparse(url or "").hostname or "").lower()
        return h[4:] if h.startswith("www.") else h
    except Exception:
        return ""


def is_official_top_item(item: dict[str, Any], source: dict[str, Any]) -> bool:
    """Strictly verify that a TÖP & Alanlar item comes ONLY from that area's own verified official channel."""
    if source.get("tab") != "top":
        return True
    if not source.get("source_verified", True):
        return False
    link = str(item.get("link") or "").strip()
    if not link.startswith(("http://", "https://")):
        return False
    host = _extract_host(link)
    if not host or "news.google.com" in host or "bing.com" in host:
        return False

    official_sources = source.get("official_sources") or {}
    allowed_hosts: set[str] = set()
    for d in source.get("officialDomains") or []:
        clean = str(d or "").lower().lstrip("www.")
        if clean:
            allowed_hosts.add(clean)
    if source.get("website"):
        wh = _extract_host(str(source["website"]))
        if wh:
            allowed_hosts.add(wh)
    if official_sources.get("rss"):
        rh = _extract_host(str(official_sources["rss"]))
        if rh:
            allowed_hosts.add(rh)
    if official_sources.get("youtube") or source.get("youtubeHandle") or source.get("youtubeChannelId"):
        allowed_hosts.update({"youtube.com", "youtu.be", "m.youtube.com"})
    if official_sources.get("telegram"):
        allowed_hosts.add("t.me")
    if official_sources.get("instagram"):
        allowed_hosts.add("instagram.com")
    if official_sources.get("x"):
        allowed_hosts.update({"x.com", "twitter.com"})
    if official_sources.get("facebook"):
        allowed_hosts.add("facebook.com")

    if not allowed_hosts:
        return False
    return any(host == ah or host.endswith("." + ah) for ah in allowed_hosts)


def _fetch_public_telegram_channel(telegram_url_or_handle: str, source: dict[str, Any]) -> list[dict[str, Any]]:
    """Fetch posts from a verified PUBLIC Telegram channel preview (https://t.me/s/<channel>)."""
    raw_handle = str(telegram_url_or_handle or "").strip()
    if not raw_handle:
        return []
    m = re.search(r"(?:t\.me/(?:s/)?|@)?([A-Za-z0-9_]{4,})", raw_handle)
    if not m:
        return []
    handle = m.group(1)
    preview_url = f"https://t.me/s/{handle}"
    items: list[dict[str, Any]] = []
    try:
        raw, ctype, _ = fetch_url(preview_url, timeout=10)
        html_text = decode_bytes(raw, ctype)
        blocks = re.split(r'<div[^>]+class="tgme_widget_message_wrap\b', html_text)[1:]
        for blk in blocks[-MAX_ITEMS_PER_SOURCE:]:
            lm = re.search(r'data-post="([^"]+)"', blk)
            if not lm:
                continue
            post_ref = lm.group(1).strip()
            link = f"https://t.me/{post_ref}"
            tm = re.search(r'<div[^>]+class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)</div>', blk)
            text = strip_html(tm.group(1)) if tm else ""
            if len(text) < 12:
                continue
            first_line = text.split("\n", 1)[0].strip()
            title = (first_line[:115].rsplit(" ", 1)[0] + "…") if len(first_line) > 118 else first_line
            summary = (text[:280].rsplit(" ", 1)[0] + "…") if len(text) > 280 else text
            dm = re.search(r'<time[^>]+datetime="([^"]+)"', blk)
            published_at, ts = parse_date_to_iso(dm.group(1) if dm else "")
            im = re.search(r"background-image:url\('([^']+)'\)", blk)
            image = im.group(1) if (im and im.group(1).startswith("http")) else ""
            item_id = hashlib.sha1(f"{source['id']}:{link}".encode("utf-8"), usedforsecurity=False).hexdigest()[:14]
            items.append(
                {
                    "id": item_id,
                    "title": title,
                    "link": link,
                    "summary": summary,
                    "content": text[:4000] if len(text) > len(summary) + 40 else "",
                    "image": image,
                    "publishedAt": published_at,
                    "timestamp": ts,
                    "author": f"@{handle}",
                    "categories": ["Telegram"],
                    "sourceId": source["id"],
                    "sourceName": source.get("shortName") or source["name"],
                    "sourceFullName": source["name"],
                    "sourceTag": source.get("tag", ""),
                    "platform": "telegram",
                    "platformLabel": "Telegram",
                    "tab": source["tab"],
                    "lang": source.get("lang", "tr"),
                }
            )
    except Exception:
        return []
    return items


def _parse_html_listing(html_text: str, base_url: str, source: dict[str, Any]) -> list[dict[str, Any]]:
    """Extract direct article links and titles from Turkish news homepages that do not expose RSS XML."""
    items: list[dict[str, Any]] = []
    seen_paths: set[str] = set()
    base_host = _extract_host(base_url)
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    base_ts = datetime.datetime.now(datetime.timezone.utc).timestamp()

    skip_prefixes = (
        "kategori/", "category/", "tag/", "etiket/", "etiketler/", "yazar/",
        "author/", "sayfa/", "page/", "iletisim", "kunye", "hakkimizda",
        "wp-content/", "wp-includes/", "assets/", "gizlilik", "cerez", "abone",
        "video-galeri", "foto-galeri", "arsiv", "arama", "search",
    )
    skip_exts = (".css", ".js", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".woff", ".woff2", ".pdf", ".xml")

    for m in re.finditer(r'<a\b[^>]*href=["\']([^"\']+)["\'][^>]*>([\s\S]{0,1200}?)</a>', html_text, re.IGNORECASE):
        raw_href = html.unescape(m.group(1).strip())
        if not raw_href or raw_href.startswith(("#", "javascript:", "mailto:", "tel:")):
            continue
        full_url = urllib.parse.urljoin(base_url, raw_href)
        parsed = urllib.parse.urlparse(full_url)
        if parsed.scheme not in ("http", "https"):
            continue
        if base_host and _extract_host(full_url) != base_host:
            continue
        path = parsed.path.strip("/")
        low_path = path.lower()
        if not path or len(path) < 12 or low_path in seen_paths:
            continue
        if any(low_path.startswith(pref) for pref in skip_prefixes):
            continue
        if any(low_path.endswith(ext) for ext in skip_exts):
            continue
        # Require article-like slug (hyphenated title, /haber/, .html, or trailing numeric ID)
        if "-" not in path and not low_path.endswith(".html") and not re.search(r"\d{4,}", path):
            continue

        inner = m.group(2)
        title = re.sub(r"<[^>]+>", " ", inner)
        title = re.sub(r"\s+", " ", unescape_html_deep(title)).strip()
        # Strip trailing timestamp patterns like "25.12.2026 22:53"
        title = re.sub(r"\s+\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?\s*$", "", title).strip()
        if len(title) < 22 or len(title) > 180:
            continue
        if "'+data[" in title.replace(" ", "") or "javascript" in title.lower():
            continue

        seen_paths.add(low_path)
        img = upgrade_image_url(extract_first_image_from_html(inner, base_url))
        idx = len(items)
        item_id = hashlib.sha1(f"{source['id']}:{full_url}".encode("utf-8"), usedforsecurity=False).hexdigest()[:14]
        items.append(
            {
                "id": item_id,
                "title": title,
                "link": full_url,
                "summary": "",
                "content": "",
                "image": img,
                "publishedAt": now_iso,
                "timestamp": base_ts - idx * 60,
                "author": source.get("shortName") or source["name"],
                "categories": [],
                "sourceId": source["id"],
                "sourceName": source.get("shortName") or source["name"],
                "sourceFullName": source["name"],
                "sourceTag": source.get("tag", ""),
                "tab": source["tab"],
                "lang": source.get("lang", "tr"),
            }
        )
        if len(items) >= MAX_ITEMS_PER_SOURCE:
            break
    return items


def fetch_source(source: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    is_top = source.get("tab") == "top"
    official = source.get("official_sources") or {}

    if is_top and not source.get("source_verified", True):
        return [], {
            "id": source["id"],
            "name": source["name"],
            "tab": source["tab"],
            "ok": True,
            "count": 0,
            "usedUrl": "",
            "error": "Doğrulanmış resmî kaynak bekleniyor",
        }

    # For TÖP & Alanlar: strictly disallow third-party search engines (Google/Bing News)
    raw_urls = [source.get("url") or official.get("rss") or ""] + list(source.get("fallbackUrls") or [])
    urls_to_try = [
        u for u in raw_urls
        if u and (not is_top or ("news.google.com" not in u and "bing.com" not in u))
    ]

    items: list[dict[str, Any]] = []
    used_url = urls_to_try[0] if urls_to_try else ""
    last_error = ""

    # Priority 1: Official Website RSS
    for u in urls_to_try:
        try:
            raw, ctype, final_url = fetch_url(u)
            xml_text = decode_bytes(raw, ctype)
            if "resmigazete.gov.tr" in u and "<html" in xml_text[:1000].lower():
                parsed = _parse_resmi_gazete_html(xml_text, source)
            elif source.get("htmlListing") and "news.google.com" not in u and "<html" in xml_text[:2000].lower():
                parsed = _parse_html_listing(xml_text, final_url, source)
            else:
                parsed = parse_feed_xml(xml_text, {**source, "url": u})
                if not parsed and not is_top and "news.google.com" not in u and "<html" in xml_text[:2000].lower():
                    parsed = _parse_html_listing(xml_text, final_url, source)
            if parsed:
                if is_top:
                    for it in parsed:
                        it["platform"] = "web"
                        it["platformLabel"] = "Resmî Web"
                items = parsed
                used_url = final_url
                last_error = ""
                break
            else:
                last_error = "Akış boş döndü"
        except Exception as exc:
            last_error = f"{type(exc).__name__}: {str(exc)[:110]}"

    # Priority 2: Official YouTube Channel Atom RSS
    yt_rss = ""
    if source.get("youtubeChannelId"):
        yt_rss = f"https://www.youtube.com/feeds/videos.xml?channel_id={source['youtubeChannelId']}"
    elif source.get("youtubeHandle"):
        yt_rss = resolve_youtube_feed_url(source["youtubeHandle"])
    elif is_top and official.get("youtube"):
        yt_url = str(official["youtube"])
        hm = re.search(r"/@([A-Za-z0-9_.-]+)", yt_url)
        cm = re.search(r"/channel/(UC[A-Za-z0-9_-]{22})", yt_url)
        if cm:
            yt_rss = f"https://www.youtube.com/feeds/videos.xml?channel_id={cm.group(1)}"
        elif hm:
            yt_rss = resolve_youtube_feed_url(hm.group(1))

    if yt_rss and yt_rss != source.get("url"):
        try:
            raw, ctype, _ = fetch_url(yt_rss, timeout=10)
            yt_xml = decode_bytes(raw, ctype)
            yt_items = parse_feed_xml(yt_xml, {**source, "url": yt_rss, "tag": "YouTube"})
            for it in yt_items:
                if not it["image"]:
                    it["image"] = _youtube_thumb_from_link(it["link"])
                if is_top:
                    it["platform"] = "youtube"
                    it["platformLabel"] = "YouTube"
            items.extend(yt_items)
            if items and last_error:
                last_error = ""
            if not used_url and yt_items:
                used_url = yt_rss
        except Exception:
            pass

    # Priority 3: Official Public Telegram Channel
    if is_top and official.get("telegram"):
        tg_items = _fetch_public_telegram_channel(str(official["telegram"]), source)
        if tg_items:
            items.extend(tg_items)
            if not used_url:
                used_url = str(official["telegram"])

    # Enforce strict official-only filter on TÖP & Alanlar (never leak 3rd-party news sites)
    if is_top:
        items = [it for it in items if is_official_top_item(it, source)]

    seen: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for it in items:
        if it["link"] not in seen:
            seen.add(it["link"])
            deduped.append(it)
    deduped.sort(key=lambda x: x.get("timestamp", 0.0), reverse=True)

    has_official_social_only = is_top and not urls_to_try and not yt_rss and not official.get("telegram")
    status = {
        "id": source["id"],
        "name": source["name"],
        "tab": source["tab"],
        "ok": len(deduped) > 0 or has_official_social_only,
        "count": len(deduped),
        "usedUrl": used_url,
        "error": "" if (deduped or has_official_social_only) else (last_error or "Resmî kanalda yeni paylaşım yok"),
    }
    return deduped, status


# ==================== PHOTO ENRICHMENT (og:image) ====================
_IMG_CACHE_LOCK = threading.Lock()


def _load_json_cache(path: Path) -> dict[str, str]:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def _save_json_cache(path: Path, cache: dict[str, str], max_entries: int = 3000) -> None:
    try:
        if len(cache) > max_entries:
            keys = list(cache.keys())[-max_entries:]
            cache = {k: cache[k] for k in keys}
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def extract_og_description_from_head(head_html: str) -> str:
    patterns = (
        r'<meta[^>]+(?:property|name)=["\'](?:og:description|description|twitter:description)["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:description|description|twitter:description)["\']',
    )
    for pat in patterns:
        m = re.search(pat, head_html, re.IGNORECASE)
        if m:
            desc = strip_html(m.group(1))
            if len(desc) >= 24:
                return (desc[:280].rsplit(" ", 1)[0] + "…") if len(desc) > 280 else desc
    return ""


def _probe_og_meta(url: str) -> tuple[str, str]:
    try:
        raw, ctype, final_url = fetch_url(
            url,
            timeout=6,
            max_bytes=131072,
        )
        text = decode_bytes(raw, ctype)
        img = extract_og_image_from_head(text, final_url)
        if not img:
            img = extract_first_image_from_html(text, final_url)
        desc = extract_og_description_from_head(text)
        return upgrade_image_url(img), desc
    except Exception:
        return "", ""


def enrich_missing_images(items: list[dict[str, Any]], max_fetch: int = 400, max_workers: int = 24) -> int:
    """Populate missing/low-res photos AND missing summaries via cached lightweight head requests."""
    cache = _load_json_cache(IMAGE_CACHE_PATH)
    to_fetch: list[dict[str, Any]] = []
    cached_hits = 0

    for it in items:
        cur_img = upgrade_image_url(it.get("image") or "")
        it["image"] = cur_img
        needs_img = not cur_img or _is_low_res_image_url(cur_img)
        needs_summary = not (it.get("summary") or "").strip()
        if not needs_img and not needs_summary:
            continue
        link = it.get("link", "")
        if not link.startswith(("http://", "https://")) or "news.google.com" in link:
            continue
        if not needs_summary and link in cache:
            cand = upgrade_image_url(cache[link])
            if cand and not _is_low_res_image_url(cand):
                it["image"] = cand
                cached_hits += 1
        else:
            to_fetch.append(it)

    to_fetch = to_fetch[:max_fetch]
    new_hits = 0

    if to_fetch:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
            futs = {pool.submit(_probe_og_meta, it["link"]): it for it in to_fetch}
            for fut in concurrent.futures.as_completed(futs):
                it = futs[fut]
                try:
                    img, desc = fut.result()
                except Exception:
                    img, desc = "", ""
                with _IMG_CACHE_LOCK:
                    if img or it["link"] not in cache:
                        cache[it["link"]] = img
                if img and (not it.get("image") or _is_low_res_image_url(it.get("image") or "")):
                    it["image"] = img
                    new_hits += 1
                if desc and not (it.get("summary") or "").strip():
                    it["summary"] = desc
        _save_json_cache(IMAGE_CACHE_PATH, cache)

    return cached_hits + new_hits


# ==================== TURKISH TRANSLATION ENGINE ====================
_TR_CACHE_LOCK = threading.Lock()


def _translate_single_raw(text: str, source_lang: str = "auto", target_lang: str = "tr") -> str:
    clean = unescape_html_deep(text).strip()
    if not clean:
        return ""
    # Split long texts cleanly under ~1800 chars per request
    if len(clean) > 1800:
        parts = re.split(r"(?<=[.!?])\s+", clean)
        chunks: list[str] = []
        buf = ""
        for p in parts:
            if len(buf) + len(p) + 1 > 1600 and buf:
                chunks.append(buf)
                buf = p
            else:
                buf = f"{buf} {p}".strip()
        if buf:
            chunks.append(buf)
        return " ".join(_translate_single_raw(c, source_lang, target_lang) for c in chunks)

    url = (
        "https://translate.googleapis.com/translate_a/single"
        f"?client=gtx&sl={urllib.parse.quote(source_lang)}&tl={urllib.parse.quote(target_lang)}"
        f"&dt=t&q={urllib.parse.quote(clean)}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=8, context=_make_ssl_context()) as resp:  # nosec B310
        data = json.loads(resp.read().decode("utf-8"))
        if isinstance(data, list) and data and isinstance(data[0], list):
            raw_tr = "".join(seg[0] for seg in data[0] if isinstance(seg, list) and seg and seg[0]).strip()
            return clean_translation_text(raw_tr)
    return clean_translation_text(clean)


def translate_texts_to_tr(texts: list[str], source_lang: str = "auto") -> list[str]:
    """Translate a list of text blocks to Turkish with persistent disk caching."""
    cache = _load_json_cache(TR_CACHE_PATH)
    results = [""] * len(texts)
    pending: list[tuple[int, str, str]] = []

    for idx, txt in enumerate(texts):
        clean = (txt or "").strip()
        if not clean:
            results[idx] = ""
            continue
        key = hashlib.sha1(f"tr:{clean}".encode("utf-8"), usedforsecurity=False).hexdigest()[:16]
        if key in cache:
            results[idx] = clean_translation_text(cache[key])
        else:
            pending.append((idx, key, clean))

    if pending:
        def _run(job: tuple[int, str, str]) -> tuple[int, str, str]:
            idx, key, clean = job
            try:
                tr = _translate_single_raw(clean, source_lang=source_lang, target_lang="tr")
                return idx, key, tr
            except Exception:
                return idx, key, ""

        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            for idx, key, tr in pool.map(_run, pending):
                if tr:
                    results[idx] = tr
                    with _TR_CACHE_LOCK:
                        cache[key] = tr
                else:
                    results[idx] = texts[idx]
        _save_json_cache(TR_CACHE_PATH, cache, max_entries=5000)

    return results


def enrich_foreign_translations(items: list[dict[str, Any]]) -> int:
    """Pre-translate foreign-language headlines & summaries into titleTr / summaryTr."""
    cache = _load_json_cache(TR_CACHE_PATH)
    foreign = [it for it in items if (it.get("lang") or "tr") != "tr"]
    if not foreign:
        return 0

    # Combine title + summary separated by a rare delimiter so 1 HTTP call translates both!
    SEP = " ||| "
    pending: list[tuple[dict[str, Any], str, str]] = []
    translated_count = 0

    for it in foreign:
        title = (it.get("title") or "").strip()
        summary = (it.get("summary") or "").strip()
        payload = f"{title}{SEP}{summary}" if summary else title
        key = hashlib.sha1(f"item_tr:{payload}".encode("utf-8"), usedforsecurity=False).hexdigest()[:16]
        if key in cache and cache[key]:
            parts = cache[key].split("|||", 1)
            it["titleTr"] = clean_translation_text(parts[0])
            it["summaryTr"] = clean_translation_text(parts[1]) if len(parts) > 1 else ""
            translated_count += 1
        else:
            pending.append((it, key, payload))

    if pending:
        def _tr_job(job: tuple[dict[str, Any], str, str]) -> tuple[dict[str, Any], str, str]:
            it, key, payload = job
            try:
                out = _translate_single_raw(payload, source_lang=it.get("lang", "en"), target_lang="tr")
                return it, key, out
            except Exception:
                return it, key, ""

        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
            for it, key, out in pool.map(_tr_job, pending):
                if out:
                    parts = out.split("|||", 1)
                    it["titleTr"] = clean_translation_text(parts[0])
                    it["summaryTr"] = clean_translation_text(parts[1]) if len(parts) > 1 else ""
                    with _TR_CACHE_LOCK:
                        cache[key] = out
                    translated_count += 1
        _save_json_cache(TR_CACHE_PATH, cache, max_entries=5000)

    return translated_count


def fetch_all_sources(
    config: dict[str, Any],
    max_workers: int = 14,
    enrich_photos: bool = True,
    translate_foreign: bool = True,
) -> dict[str, Any]:
    sources = config.get("sources", [])
    all_items: list[dict[str, Any]] = []
    statuses: dict[str, dict[str, Any]] = {}

    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
        future_map = {pool.submit(fetch_source, src): src for src in sources}
        for fut in concurrent.futures.as_completed(future_map):
            src = future_map[fut]
            try:
                items, st = fut.result()
                all_items.extend(items)
                statuses[src["id"]] = st
            except Exception as exc:
                statuses[src["id"]] = {
                    "id": src["id"],
                    "name": src["name"],
                    "tab": src["tab"],
                    "ok": False,
                    "count": 0,
                    "usedUrl": src["url"],
                    "error": str(exc)[:110],
                }

    all_items.sort(key=lambda x: x.get("timestamp", 0.0), reverse=True)

    # Enrich missing article photos and foreign Turkish translations in parallel
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as stage_pool:
        f_img = stage_pool.submit(enrich_missing_images, all_items) if enrich_photos else None
        f_tr = stage_pool.submit(enrich_foreign_translations, all_items) if translate_foreign else None
        if f_img:
            f_img.result()
        if f_tr:
            f_tr.result()

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    ordered_statuses = [statuses[s["id"]] for s in sources if s["id"] in statuses]

    return {
        "generatedAt": now_iso,
        "tabs": config.get("tabs", []),
        "topDirectory": config.get("topDirectory", []),
        "sources": sources,
        "sourceStatus": ordered_statuses,
        "items": all_items,
    }


def discover_feed_url(page_url: str) -> dict[str, Any]:
    url = page_url.strip()
    if not url.startswith(("http://", "https://")):
        url = "https://" + url

    raw, ctype, final_url = fetch_url(url, timeout=12)
    text = decode_bytes(raw, ctype)

    head_low = text[:500].lower()
    if any(tok in head_low for tok in ("<rss", "<feed", "<rdf:rdf", "<?xml")):
        try:
            root = ET.fromstring(_clean_xml(text))  # nosec B314
            title = ""
            for el in root.iter():
                if _local_name(el.tag) == "title" and el.text and el.text.strip():
                    title = strip_html(el.text)
                    break
            return {"ok": True, "feedUrl": final_url, "title": title or urllib.parse.urlparse(final_url).netloc}
        except Exception:
            pass

    page_title = ""
    tm = re.search(r"<title[^>]*>(.*?)</title>", text, re.IGNORECASE | re.DOTALL)
    if tm:
        page_title = strip_html(tm.group(1)).split("|")[0].split("–")[0].split("-")[0].strip()

    candidates: list[str] = []
    for m in re.finditer(r"<link\b[^>]+>", text, re.IGNORECASE):
        tag = m.group(0)
        if re.search(r'type=["\']application/(rss|atom)\+xml["\']', tag, re.IGNORECASE):
            hm = re.search(r'href=["\']([^"\']+)["\']', tag, re.IGNORECASE)
            if hm:
                candidates.append(urllib.parse.urljoin(final_url, html.unescape(hm.group(1))))

    parsed = urllib.parse.urlparse(final_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    for suffix in ("/feed/", "/rss", "/rss.xml", "/feed.xml", "/atom.xml", "/service/rss.php"):
        cand = origin + suffix
        if cand not in candidates:
            candidates.append(cand)

    for cand in candidates[:6]:
        try:
            r2, c2, f2 = fetch_url(cand, timeout=8)
            t2 = decode_bytes(r2, c2)
            items = parse_feed_xml(t2, {"id": "probe", "name": page_title or parsed.netloc, "tab": "sol", "url": f2, "siteUrl": origin})
            if items:
                return {"ok": True, "feedUrl": f2, "title": page_title or parsed.netloc, "sampleCount": len(items)}
        except Exception:
            continue

    return {"ok": False, "error": "Bu adreste otomatik RSS akışı bulunamadı. Doğrudan RSS adresini girebilirsiniz."}


class _ArticleTextParser(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg", "iframe", "button"}
    BLOCK_BOUNDARY_TAGS = {"p", "div", "section", "article", "main", "blockquote", "h1", "h2", "h3", "h4", "ul", "ol", "li", "figure", "figcaption", "hr"}
    BOILERPLATE_RE = re.compile(
        r"(kaydetmek için giriş yap|uygulamasını indirdiniz mi|whatsapp.{0,20}takip edin|gelişmelerden anında haberdar|çerez politikası|abone ol|tüm hakları saklıdır)",
        re.IGNORECASE,
    )

    def __init__(self) -> None:
        super().__init__()
        self.skip_depth = 0
        self.in_p = False
        self.in_heading = False
        self.in_article = 0
        self.current: list[str] = []
        self.article_blocks: list[str] = []
        self.all_blocks: list[str] = []
        self.og_image = ""
        self.og_title = ""

    def _flush_current(self) -> None:
        if not self.in_p:
            return
        text = re.sub(r"\s+", " ", unescape_html_deep("".join(self.current))).strip()
        min_len = 22 if self.in_heading else 38
        if len(text) >= min_len and not self.BOILERPLATE_RE.search(text):
            if self.in_article > 0:
                self.article_blocks.append(text)
            self.all_blocks.append(text)
        self.in_p = False
        self.in_heading = False
        self.current = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t == "meta":
            prop = attr_map.get("property", "").lower() or attr_map.get("name", "").lower()
            if prop == "og:image" and not self.og_image:
                self.og_image = unescape_html_deep(attr_map.get("content", ""))
            elif prop == "og:title" and not self.og_title:
                self.og_title = unescape_html_deep(attr_map.get("content", ""))
            return

        if t in self.SKIP_TAGS:
            self._flush_current()
            self.skip_depth += 1
            return
        if self.skip_depth > 0:
            return
        # HTML5 allows omitting </p>; flush any open paragraph before starting a new block element
        if self.in_p and t in self.BLOCK_BOUNDARY_TAGS:
            self._flush_current()
        if t in ("article", "main"):
            self.in_article += 1
        if t in ("p", "blockquote", "h2", "h3"):
            self.in_p = True
            self.in_heading = t in ("h2", "h3")
            self.current = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if self.skip_depth > 0:
            return
        if self.in_p and t in self.BLOCK_BOUNDARY_TAGS:
            self._flush_current()
        if t in ("article", "main"):
            self.in_article = max(0, self.in_article - 1)

    def handle_data(self, data: str) -> None:
        if self.skip_depth == 0 and self.in_p:
            self.current.append(data)


def extract_article_text(url: str) -> dict[str, Any]:
    raw, ctype, final_url = fetch_url(url, timeout=12)
    text = decode_bytes(raw, ctype)
    parser = _ArticleTextParser()
    parser.feed(text)
    parser._flush_current()
    blocks = parser.article_blocks if len(parser.article_blocks) >= 2 else parser.all_blocks
    cleaned: list[str] = []
    for b in blocks:
        if not cleaned or cleaned[-1] != b:
            cleaned.append(b)
    return {
        "ok": len(cleaned) > 0,
        "url": final_url,
        "title": unescape_html_deep(parser.og_title),
        "image": parser.og_image,
        "paragraphs": cleaned[:45],
    }


def load_sources_config(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


if __name__ == "__main__":
    cfg = load_sources_config(ROOT_DIR / "sources.json")
    result = fetch_all_sources(cfg)
    ok_count = sum(1 for s in result["sourceStatus"] if s["ok"])
    total = len(result["sourceStatus"])
    with_img = sum(1 for i in result["items"] if i.get("image"))
    with_tr = sum(1 for i in result["items"] if i.get("titleTr"))
    print(f"Fetched {len(result['items'])} items from {ok_count}/{total} sources | photos: {with_img} | translated: {with_tr}")
    for st in result["sourceStatus"]:
        mark = "OK  " if st["ok"] else "FAIL"
        extra = f"({st['count']} haber)" if st["ok"] else f"-> {st['error']}"
        print(f"  [{mark}] [{st['tab']:7}] {st['name']:28} {extra}")
