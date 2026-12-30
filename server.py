#!/usr/bin/env python3
"""
Bulten local web + API server (Windows & LAN Android access).
Pure Python 3.12 standard library, zero external packages.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import socket
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from ai_summary import get_public_ai_status, save_ai_settings, summarize_articles
from fetcher import (
    discover_feed_url,
    enrich_foreign_translations,
    enrich_missing_images,
    extract_article_text,
    fetch_all_sources,
    fetch_source,
    load_sources_config,
    translate_texts_to_tr,
)
from tts_engine import (
    AUDIO_CACHE_DIR,
    DEFAULT_EMOTION,
    DEFAULT_VOICE,
    get_tts_status,
    preload_in_background,
    synthesize_speech,
)

ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT / "public"
SOURCES_PATH = ROOT / "sources.json"
CACHE_PATH = PUBLIC_DIR / "data" / "feeds.json"

CACHE_TTL_SECONDS = 10 * 60  # 10 minutes

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")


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
            return data
        except Exception:
            with self._lock:
                self._refreshing = False
            raise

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
            port = self.server.server_address[1]
            lan_urls = [f"http://{ip}:{port}" for ip in get_lan_ips()]
            self._send_json(
                {
                    "ok": True,
                    "mode": "local",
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

        if path.startswith("/api/tts/audio/"):
            fname = Path(urllib.parse.unquote(path[len("/api/tts/audio/"):])).name
            if not fname.endswith(".wav"):
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            wav_file = (AUDIO_CACHE_DIR / fname).resolve()
            try:
                wav_file.relative_to(AUDIO_CACHE_DIR.resolve())
            except ValueError:
                self.send_error(HTTPStatus.FORBIDDEN)
                return
            if not wav_file.exists():
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            self._serve_audio_wav(wav_file)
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
            url = qs.get("url", [""])[0].strip()
            if not url.startswith(("http://", "https://")):
                self._send_json({"ok": False, "error": "Geçersiz URL"}, status=HTTPStatus.BAD_REQUEST)
                return
            try:
                result = extract_article_text(url)
                self._send_json(result)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/discover":
            try:
                body = self._read_json_body()
                url = str(body.get("url", "")).strip()
                if not url:
                    self._send_json({"ok": False, "error": "URL boş olamaz"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = discover_feed_url(url)
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
            return

        if path == "/api/custom-feed":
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
                if not src["url"].startswith(("http://", "https://")):
                    self._send_json({"ok": False, "error": "Geçersiz RSS adresi"}, status=HTTPStatus.BAD_REQUEST)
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

        if path == "/api/tts/speak":
            try:
                body = self._read_json_body()
                text = str(body.get("text") or "").strip()
                voice = str(body.get("voice") or DEFAULT_VOICE).strip()
                emotion = str(body.get("emotion") or DEFAULT_EMOTION).strip()
                if not text:
                    self._send_json({"ok": False, "error": "Seslendirilecek metin boş"}, status=HTTPStatus.BAD_REQUEST)
                    return
                res = synthesize_speech(text, voice=voice, emotion=emotion)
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
                        res["audio"] = synthesize_speech(res["summary"], voice=voice, emotion=emotion)
                    except Exception as tts_exc:
                        res["audio"] = {"ok": False, "error": f"Seslendirme hatası: {tts_exc}"}
                self._send_json(res)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Özetleme hatası: {exc}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/ai/settings":
            try:
                body = self._read_json_body()
                status_obj = save_ai_settings(body)
                self._send_json({"ok": True, "ai": status_obj})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        self._send_json({"ok": False, "error": "Bulunamadı"}, status=HTTPStatus.NOT_FOUND)

    def _serve_audio_wav(self, wav_path: Path) -> None:
        data = wav_path.read_bytes()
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
                    self.send_header("Content-Type", "audio/wav")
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
        self.send_header("Content-Type", "audio/wav")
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
    parser.add_argument("--host", default="0.0.0.0", help="Dinlenecek adres (varsayilan: 0.0.0.0)")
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
