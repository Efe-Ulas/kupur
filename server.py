#!/usr/bin/env python3
"""
Bulten local web + API server (Windows & LAN Android access).
Pure Python 3.12 standard library, zero external packages.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import zipfile
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from ai_summary import get_public_ai_status, save_ai_settings, summarize_articles
from archive_recovery import recover_article
from fetcher import (
    discover_feed_url,
    enrich_foreign_translations,
    enrich_missing_images,
    extract_article_text,
    fetch_all_sources,
    fetch_source,
    is_safe_public_url,
    load_sources_config,
    translate_texts_to_tr,
)
from tts_engine import (
    AUDIO_CACHE_DIR,
    DEFAULT_EMOTION,
    DEFAULT_VOICE,
    cancel_speech_session,
    create_speech_session,
    get_session_chunk,
    get_tts_status,
    preload_in_background,
    synthesize_speech,
)

ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT / "public"
SOURCES_PATH = ROOT / "sources.json"
CACHE_PATH = PUBLIC_DIR / "data" / "feeds.json"
ALERTS_PREFS_PATH = ROOT / ".alert_prefs.json"
APP_VERSION = "2.1.1"
GITHUB_REPO = "Efe-Ulas/kupur"
GITHUB_LATEST_RELEASE_API = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
GITHUB_MAIN_ZIP_URL = f"https://github.com/{GITHUB_REPO}/archive/refs/heads/main.zip"

_UPDATE_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}


def compare_semver(a: str, b: str) -> int:
    def _parts(v: str) -> list[int]:
        out: list[int] = []
        for tok in str(v or "").strip().lstrip("vV").split("."):
            m = re.match(r"(\d+)", tok)
            out.append(int(m.group(1)) if m else 0)
        return out or [0]

    pa, pb = _parts(a), _parts(b)
    n = max(len(pa), len(pb))
    for i in range(n):
        va = pa[i] if i < len(pa) else 0
        vb = pb[i] if i < len(pb) else 0
        if va != vb:
            return 1 if va > vb else -1
    return 0


def check_github_update(force: bool = False) -> dict[str, Any]:
    now = time.time()
    if not force and _UPDATE_CACHE["data"] is not None and (now - float(_UPDATE_CACHE["ts"])) < 600:
        return dict(_UPDATE_CACHE["data"])
    base = {
        "ok": False,
        "currentVersion": APP_VERSION,
        "hasUpdate": False,
    }
    try:
        if not GITHUB_LATEST_RELEASE_API.startswith("https://api.github.com/"):
            raise ValueError("Invalid GitHub release endpoint")
        req = urllib.request.Request(
            GITHUB_LATEST_RELEASE_API,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"KupurDesktop/{APP_VERSION}",
            },
        )
        with urllib.request.urlopen(req, timeout=8) as resp:  # nosec B310
            rel = json.loads(resp.read().decode("utf-8"))
        tag = str(rel.get("tag_name") or "").strip()
        latest = tag.lstrip("vV")
        html_url = str(rel.get("html_url") or f"https://github.com/{GITHUB_REPO}/releases/latest")
        apk_url = ""
        for asset in rel.get("assets") or []:
            if str(asset.get("name") or "").lower().endswith(".apk"):
                apk_url = str(asset.get("browser_download_url") or "")
                break
        res = {
            "ok": True,
            "currentVersion": APP_VERSION,
            "latestVersion": latest,
            "tagName": tag,
            "releaseTitle": str(rel.get("name") or f"KÜPÜR {tag}"),
            "releaseUrl": html_url,
            "apkUrl": apk_url or html_url,
            "hasUpdate": bool(latest) and compare_semver(latest, APP_VERSION) > 0,
        }
        _UPDATE_CACHE["ts"] = now
        _UPDATE_CACHE["data"] = res
        return dict(res)
    except Exception as exc:
        base["error"] = str(exc)
        return base


def apply_windows_self_update() -> dict[str, Any]:
    """Download latest main archive from GitHub and update app files safely without touching .venv or caches."""
    if not GITHUB_MAIN_ZIP_URL.startswith("https://github.com/"):
        raise ValueError("Invalid GitHub archive endpoint")
    req = urllib.request.Request(
        GITHUB_MAIN_ZIP_URL,
        headers={"User-Agent": f"KupurDesktop/{APP_VERSION}"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # nosec B310
        raw_zip = resp.read()
    updated = 0
    allowed_prefixes = ("public/",)
    allowed_root_files = {
        "server.py",
        "desktop_app.py",
        "fetcher.py",
        "tts_engine.py",
        "ai_summary.py",
        "build_static.py",
        "kupur_bg_agent.py",
        "sources.json",
        "README.md",
    }
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            parts = member.filename.split("/", 1)
            if len(parts) != 2:
                continue
            rel = parts[1]
            if rel in allowed_root_files or any(rel.startswith(p) for p in allowed_prefixes):
                dest = (ROOT / rel).resolve()
                try:
                    dest.relative_to(ROOT.resolve())
                except ValueError:
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(zf.read(member.filename))
                updated += 1
    return {"ok": updated > 0, "updatedFiles": updated}


def get_windows_autostart() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run", 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, "KupurBackgroundAgent")
            return bool(val)
    except Exception:
        return False


def set_windows_autostart(enabled: bool) -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run", 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                pythonw = ROOT / ".venv" / "Scripts" / "pythonw.exe"
                py_exe = str(pythonw if pythonw.exists() else Path(sys.executable))
                agent = str(ROOT / "kupur_bg_agent.py")
                cmd = f'"{py_exe}" -X utf8 "{agent}"'
                winreg.SetValueEx(key, "KupurBackgroundAgent", 0, winreg.REG_SZ, cmd)
            else:
                try:
                    winreg.DeleteValue(key, "KupurBackgroundAgent")
                except FileNotFoundError:
                    pass
        return enabled
    except Exception:
        return False


def ensure_bg_agent_running() -> None:
    """Spawn kupur_bg_agent.py silently in background (single-instance mutex prevents duplicates)."""
    if os.name != "nt":
        return
    try:
        pythonw = ROOT / ".venv" / "Scripts" / "pythonw.exe"
        py_exe = str(pythonw if pythonw.exists() else Path(sys.executable))
        agent = ROOT / "kupur_bg_agent.py"
        if not agent.exists():
            return
        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        subprocess.Popen(
            [py_exe, "-X", "utf8", str(agent)],
            cwd=str(ROOT),
            env=env,
            creationflags=0x08000000,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except Exception:
        pass

CACHE_TTL_SECONDS = 10 * 60  # 10 minutes


def send_windows_toast(title: str, body: str) -> None:
    """Fire a native Windows 10/11 desktop toast notification without flashing any console window."""
    if os.name != "nt":
        return

    def _run() -> None:
        try:
            t_b64 = base64.b64encode((title or "KÜPÜR")[:120].encode("utf-8")).decode("ascii")
            b_b64 = base64.b64encode((body or "")[:240].encode("utf-8")).decode("ascii")
            ps_script = (
                "$ErrorActionPreference='SilentlyContinue';"
                f"$t=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{t_b64}'));"
                f"$b=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{b_b64}'));"
                "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null;"
                "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime] | Out-Null;"
                "$tpl=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);"
                "$nodes=$tpl.GetElementsByTagName('text');"
                "$nodes.Item(0).AppendChild($tpl.CreateTextNode($t)) | Out-Null;"
                "$nodes.Item(1).AppendChild($tpl.CreateTextNode($b)) | Out-Null;"
                "$toast=[Windows.UI.Notifications.ToastNotification]::new($tpl);"
                "$appId='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';"
                "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast);"
            )
            subprocess.Popen(
                ["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
                creationflags=0x08000000,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass

    threading.Thread(target=_run, daemon=True).start()

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")


STRICT_ALERT_ACRONYMS = {
    "abd", "ab", "bm", "nato", "töp", "hes", "kyk", "sgk", "ttb", "tmmob",
    "tbmm", "aym", "aihm", "mhrs", "isig", "rtük", "disk", "kesk", "u.s.",
    "eu", "war", "g20", "brics", "çedes", "lgbt", "lgbti",
}


def _kw_match(hay_lower: str, kw_raw: str) -> bool:
    kw = (kw_raw or "").strip().lower()
    if not kw:
        return False
    left = r"(?:^|[^a-zçğıöşü0-9])"
    right = r"(?=$|[^a-zçğıöşü0-9])" if kw in STRICT_ALERT_ACRONYMS else ""
    return re.search(left + re.escape(kw) + right, hay_lower, re.IGNORECASE) is not None


def _notify_background_matches(prev_ids: set[str], new_items: list[dict[str, Any]]) -> None:
    if not prev_ids or not ALERTS_PREFS_PATH.exists():
        return
    try:
        prefs = json.loads(ALERTS_PREFS_PATH.read_text(encoding="utf-8"))
        if not prefs.get("enabled"):
            return
        topics = prefs.get("topics") or []
        custom_kws = [str(k).strip() for k in (prefs.get("customKeywords") or []) if len(str(k).strip()) >= 2]
        disabled_sources = {str(s) for s in (prefs.get("disabledSources") or []) if s}
        if not topics and not custom_kws:
            return

        matched: list[tuple[str, dict[str, Any]]] = []
        for it in new_items:
            iid = it.get("id")
            if not iid or iid in prev_ids:
                continue
            if it.get("sourceId") in disabled_sources:
                continue
            hay = " ".join(
                str(it.get(k) or "") for k in ("title", "titleTr", "summary", "summaryTr", "sourceName")
            ).lower()
            hit_label = ""
            for t in topics:
                if t.get("id") == "top-alanlar" and it.get("tab") == "top":
                    hit_label = str(t.get("label") or "TÖP & Alanlar")
                    break
                if any(_kw_match(hay, kw) for kw in (t.get("keywords") or [])):
                    hit_label = str(t.get("label") or "")
                    break
            if not hit_label:
                for ck in custom_kws:
                    if _kw_match(hay, ck):
                        hit_label = f"#{ck}"
                        break
            if hit_label:
                matched.append((hit_label, it))

        if not matched:
            return
        if len(matched) <= 2:
            for lbl, it in matched:
                title = it.get("titleTr") or it.get("title") or ""
                send_windows_toast(f"{lbl} · {it.get('sourceName', 'KÜPÜR')}", title)
        else:
            lbl, it = matched[0]
            title = it.get("titleTr") or it.get("title") or ""
            send_windows_toast(
                f"KÜPÜR · {len(matched)} yeni konu haberi",
                f"{lbl}: {title} (+{len(matched) - 1} haber daha)",
            )
    except Exception:
        pass


class FeedStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._data: dict[str, Any] | None = None
        self._last_fetch: float = 0.0
        self._refreshing: bool = False
        self._load_disk_cache()

    def _load_disk_cache(self) -> None:
        if CACHE_PATH.exists():
            try:
                with CACHE_PATH.open("r", encoding="utf-8") as f:
                    self._data = json.load(f)
                self._last_fetch = CACHE_PATH.stat().st_mtime
            except Exception:
                self._data = None

    def _save_disk_cache(self, data: dict[str, Any]) -> None:
        try:
            CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = CACHE_PATH.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
            tmp.replace(CACHE_PATH)
        except Exception as exc:
            print(f"[warn] disk cache write failed: {exc}")

    def refresh_sync(self) -> dict[str, Any]:
        with self._lock:
            self._refreshing = True
            prev_ids = {it.get("id") for it in (self._data or {}).get("items", []) if it.get("id")}
        try:
            cfg = load_sources_config(SOURCES_PATH)
            data = fetch_all_sources(cfg)
            self._save_disk_cache(data)
            with self._lock:
                self._data = data
                self._last_fetch = time.time()
                self._refreshing = False
            ok_cnt = sum(1 for s in data["sourceStatus"] if s["ok"])
            print(f"[kupur] Yenilendi: {len(data['items'])} haber ({ok_cnt}/{len(data['sourceStatus'])} kaynak)")
            _notify_background_matches(prev_ids, data.get("items", []))
            return data
        except Exception:
            with self._lock:
                self._refreshing = False
            raise

    def trigger_background_refresh_if_stale(self) -> None:
        if self._data is None or (time.time() - self._last_fetch) > CACHE_TTL_SECONDS:
            self.trigger_background_refresh()

    def trigger_background_refresh(self) -> None:
        with self._lock:
            if self._refreshing:
                return
            self._refreshing = True

        def _worker() -> None:
            try:
                self.refresh_sync()
            except Exception as exc:
                print(f"[warn] background refresh failed: {exc}")
                with self._lock:
                    self._refreshing = False

        threading.Thread(target=_worker, daemon=True).start()

    def start_auto_refresh_loop(self, interval_seconds: int = CACHE_TTL_SECONDS) -> None:
        """Continuously refresh all sources in the background on a fixed schedule."""
        def _loop() -> None:
            while True:
                time.sleep(max(120, interval_seconds))
                try:
                    self.refresh_sync()
                except Exception as exc:
                    print(f"[warn] periodic auto-refresh failed: {exc}")

        threading.Thread(target=_loop, daemon=True).start()

    def get_feeds(self, force: bool = False) -> dict[str, Any]:
        if force or self._data is None:
            return self.refresh_sync()
        age = time.time() - self._last_fetch
        if age > CACHE_TTL_SECONDS:
            self.trigger_background_refresh()
        with self._lock:
            return dict(self._data)


STORE = FeedStore()


def get_lan_ips() -> list[str]:
    ips: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


class BultenHandler(BaseHTTPRequestHandler):
    server_version = "Bulten/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Keep terminal clean; log only errors or API calls
        msg = fmt % args
        if "/api/" in msg or " 404 " in msg or " 500 " in msg:
            print(f"[http] {self.address_string()} {msg}")

    def _is_local_client(self) -> bool:
        ip = str(self.client_address[0] or "")
        return ip in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _require_local(self) -> bool:
        if not self._is_local_client():
            self._send_json({"ok": False, "error": "Bu işlem yalnızca yerel cihazdan yapılabilir"}, status=HTTPStatus.FORBIDDEN)
            return False
        return True

    def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 256 * 1024:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/api/health":
            host, port = self.server.server_address[0], self.server.server_address[1]
            lan_urls = [f"http://{ip}:{port}" for ip in get_lan_ips()] if host in ("0.0.0.0", "::", "") else []  # nosec B104
            self._send_json(
                {
                    "ok": True,
                    "mode": "local",
                    "version": APP_VERSION,
                    "port": port,
                    "lanUrls": lan_urls,
                    "tts": get_tts_status(),
                    "ai": get_public_ai_status(),
                }
            )
            return

        if path == "/api/tts/status":
            self._send_json({"ok": True, "tts": get_tts_status(), "ai": get_public_ai_status()})
            return

        if path == "/api/ai/settings":
            self._send_json({"ok": True, "ai": get_public_ai_status()})
            return

        if path == "/api/update/check":
            force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
            self._send_json(check_github_update(force=force))
            return

        if path == "/api/background/autostart":
            self._send_json({"ok": True, "enabled": get_windows_autostart()})
            return

        if path.startswith("/api/tts/audio/"):
            fname = Path(urllib.parse.unquote(path[len("/api/tts/audio/"):])).name
            if not fname.endswith((".wav", ".mp3")):
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            audio_file = (AUDIO_CACHE_DIR / fname).resolve()
            try:
                audio_file.relative_to(AUDIO_CACHE_DIR.resolve())
            except ValueError:
                self.send_error(HTTPStatus.FORBIDDEN)
                return
            if not audio_file.exists():
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            mime = "audio/mpeg" if fname.endswith(".mp3") else "audio/wav"
            self._serve_audio_file(audio_file, mime)
            return

        if path.startswith("/api/tts/chunk/"):
            parts = path[len("/api/tts/chunk/"):].split("/", 1)
            if len(parts) != 2:
                self.send_error(HTTPStatus.BAD_REQUEST)
                return
            sid, idx_part = parts[0], parts[1].split(".", 1)[0]
            try:
                idx = int(idx_part)
            except ValueError:
                self.send_error(HTTPStatus.BAD_REQUEST)
                return
            chunk_file, mime, err = get_session_chunk(sid, idx)
            if chunk_file is None or not chunk_file.exists():
                self._send_json({"ok": False, "error": err or "Parça bulunamadı"}, status=HTTPStatus.NOT_FOUND)
                return
            self._serve_audio_file(chunk_file, mime)
            return

        if path == "/api/feeds":
            force = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
            try:
                data = STORE.get_feeds(force=force)
                data["serverMode"] = "local"
                self._send_json(data)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/article":
            if not self._require_local():
                return
            url = qs.get("url", [""])[0].strip()
            title = qs.get("title", [""])[0].strip()
            if not is_safe_public_url(url):
                self._send_json({"ok": False, "error": "Geçersiz veya izin verilmeyen URL"}, status=HTTPStatus.BAD_REQUEST)
                return
            try:
                result = recover_article(url, expected_title=title)
                self._send_json(result)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/article/recover":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                url = str(body.get("url") or "").strip()
                if not is_safe_public_url(url):
                    self._send_json({"ok": False, "error": "Geçersiz veya izin verilmeyen URL"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = recover_article(
                    url=url,
                    expected_title=str(body.get("title") or ""),
                    rss_content=str(body.get("rssContent") or ""),
                    rss_summary=str(body.get("rssSummary") or ""),
                    force=bool(body.get("force", False)),
                )
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/discover":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                url = str(body.get("url", "")).strip()
                if not url or not is_safe_public_url(url):
                    self._send_json({"ok": False, "error": "Geçersiz veya izin verilmeyen URL"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = discover_feed_url(url)
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/custom-feed":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                src = {
                    "id": str(body.get("id") or "custom-feed"),
                    "name": str(body.get("name") or "Özel Kaynak"),
                    "shortName": str(body.get("shortName") or body.get("name") or "Özel"),
                    "tab": str(body.get("tab") or "sol"),
                    "url": str(body.get("url") or "").strip(),
                    "siteUrl": str(body.get("siteUrl") or body.get("url") or "").strip(),
                    "lang": str(body.get("lang") or "tr"),
                    "tag": "Özel Kaynak",
                    "enabled": True,
                }
                if not is_safe_public_url(src["url"]):
                    self._send_json({"ok": False, "error": "Geçersiz veya izin verilmeyen RSS adresi"}, status=HTTPStatus.BAD_REQUEST)
                    return
                items, st = fetch_source(src)
                if items:
                    enrich_missing_images(items, max_fetch=25)
                    enrich_foreign_translations(items)
                self._send_json({"ok": st["ok"], "items": items, "status": st})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/translate":
            try:
                body = self._read_json_body()
                texts = body.get("texts")
                if not isinstance(texts, list) or not texts:
                    self._send_json({"ok": False, "error": "Çevrilecek metin yok"}, status=HTTPStatus.BAD_REQUEST)
                    return
                safe_texts = [str(t)[:2500] for t in texts[:45]]
                translated = translate_texts_to_tr(safe_texts, source_lang=str(body.get("sourceLang") or "auto"))
                self._send_json({"ok": True, "translations": translated})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/tts/session":
            try:
                body = self._read_json_body()
                text = str(body.get("text") or "").strip()
                lang = str(body.get("lang") or "tr").strip()
                voice = str(body.get("voice") or DEFAULT_VOICE).strip()
                emotion = str(body.get("emotion") or DEFAULT_EMOTION).strip()
                if not text:
                    self._send_json({"ok": False, "error": "Seslendirilecek metin boş"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = create_speech_session(text, lang=lang, voice=voice, emotion=emotion)
                status_code = HTTPStatus.OK if res.get("ok") else HTTPStatus.INTERNAL_SERVER_ERROR
                self._send_json(res, status=status_code)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Seslendirme hatası: {exc}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/tts/cancel":
            try:
                body = self._read_json_body()
                cancel_speech_session(body.get("sessionId"))
                self._send_json({"ok": True})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/tts/speak":
            try:
                body = self._read_json_body()
                text = str(body.get("text") or "").strip()
                lang = str(body.get("lang") or "tr").strip()
                voice = str(body.get("voice") or DEFAULT_VOICE).strip()
                emotion = str(body.get("emotion") or DEFAULT_EMOTION).strip()
                if not text:
                    self._send_json({"ok": False, "error": "Seslendirilecek metin boş"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = synthesize_speech(text, voice=voice, emotion=emotion, lang=lang)
                status_code = HTTPStatus.OK if res.get("ok") else HTTPStatus.INTERNAL_SERVER_ERROR
                self._send_json(res, status=status_code)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Seslendirme hatası: {exc}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/summarize":
            try:
                body = self._read_json_body()
                articles = body.get("articles")
                if not isinstance(articles, list) or not articles:
                    self._send_json({"ok": False, "error": "Özetlenecek haber seçilmedi"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = summarize_articles(articles)
                if res.get("ok") and body.get("speak"):
                    voice = str(body.get("voice") or DEFAULT_VOICE).strip()
                    emotion = str(body.get("emotion") or DEFAULT_EMOTION).strip()
                    try:
                        res["session"] = create_speech_session(res["summary"], lang="tr", voice=voice, emotion=emotion)
                    except Exception as tts_exc:
                        res["session"] = {"ok": False, "error": f"Seslendirme hatası: {tts_exc}"}
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Özetleme hatası: {exc}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/ai/settings":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                status_obj = save_ai_settings(body)
                self._send_json({"ok": True, "ai": status_obj})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/alerts/prefs":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                tmp = ALERTS_PREFS_PATH.with_suffix(".tmp")
                tmp.write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")
                tmp.replace(ALERTS_PREFS_PATH)
                self._send_json({"ok": True})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/notify":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                title = str(body.get("title") or "KÜPÜR").strip()
                msg = str(body.get("body") or "").strip()
                if msg:
                    send_windows_toast(title, msg)
                self._send_json({"ok": True})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/update/apply":
            if not self._require_local():
                return
            try:
                res = apply_windows_self_update()
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Güncelleme indirilemedi: {exc}"}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/background/autostart":
            if not self._require_local():
                return
            try:
                body = self._read_json_body()
                enabled = bool(body.get("enabled", True))
                actual = set_windows_autostart(enabled)
                if actual:
                    ensure_bg_agent_running()
                self._send_json({"ok": True, "enabled": actual})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        self._send_json({"ok": False, "error": "Bulunamadı"}, status=HTTPStatus.NOT_FOUND)

    def _serve_audio_file(self, audio_path: Path, mime: str = "audio/wav") -> None:
        data = audio_path.read_bytes()
        total = len(data)
        range_hdr = self.headers.get("Range", "")
        if range_hdr.startswith("bytes="):
            try:
                spec = range_hdr[6:].split(",")[0].strip()
                start_s, end_s = spec.split("-", 1)
                start = int(start_s) if start_s else 0
                end = int(end_s) if end_s else total - 1
                end = min(end, total - 1)
                if 0 <= start <= end < total:
                    chunk = data[start : end + 1]
                    self.send_response(HTTPStatus.PARTIAL_CONTENT)
                    self.send_header("Content-Type", mime)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                    self.send_header("Content-Length", str(len(chunk)))
                    self.send_header("Cache-Control", "public, max-age=3600")
                    self.end_headers()
                    self.wfile.write(chunk)
                    return
            except Exception:
                pass
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(total))
        self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(data)

    def _serve_static(self, req_path: str) -> None:
        clean = urllib.parse.unquote(req_path).lstrip("/")
        if not clean or clean.endswith("/"):
            clean = clean + "index.html"
        target = (PUBLIC_DIR / clean).resolve()
        try:
            target.relative_to(PUBLIC_DIR.resolve())
        except ValueError:
            self.send_error(HTTPStatus.FORBIDDEN)
            return

        if not target.exists() or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        ctype, _ = mimetypes.guess_type(str(target))
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") and "charset=" not in ctype:
            ctype += "; charset=utf-8"

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if target.suffix.lower() in (".html", ".js", ".css", ".json", ".webmanifest"):
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    parser = argparse.ArgumentParser(description="Bulten Medya Takip Sunucusu")
    parser.add_argument("--host", default="127.0.0.1", help="Dinlenecek adres (varsayilan: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Port (varsayilan: 8765)")
    parser.add_argument("--no-prefetch", action="store_true", help="Baslangicta arka plan guncellemesini atla")
    args = parser.parse_args()

    if not args.no_prefetch:
        STORE.trigger_background_refresh()
    STORE.start_auto_refresh_loop(CACHE_TTL_SECONDS)
    preload_in_background()

    httpd = ThreadingHTTPServer((args.host, args.port), BultenHandler)
    print("============================================================")
    print(f"  KUPUR calisiyor -> http://localhost:{args.port}")
    for ip in get_lan_ips():
        print(f"  Android (ayni Wi-Fi) -> http://{ip}:{args.port}")
    print("  Durdurmak icin Ctrl+C")
    print("============================================================")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[kupur] Kapatiliyor...")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
