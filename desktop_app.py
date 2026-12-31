#!/usr/bin/env python3
"""
KÜPÜR — Native Windows Masaüstü Uygulaması (WebView2).
Tarayıcı açmadan kendi penceresinde, yerel sunucu + internet akışı + sesli özetle çalışır.
"""

from __future__ import annotations

import socket
import sys
import threading
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import webview  # type: ignore

from server import (
    BultenHandler,
    STORE,
    ensure_bg_agent_running,
    get_windows_autostart,
    set_windows_autostart,
)
from tts_engine import preload_in_background


def _pick_free_port(preferred: int = 8765) -> int:
    for port in (preferred, 0):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(("127.0.0.1", port))
                return int(s.getsockname()[1])
        except OSError:
            continue
    return 8765


class _DesktopApi:
    """Optional bridge exposed to window.pywebview.api if needed."""

    def open_external(self, url: str) -> None:
        if url.startswith(("http://", "https://")):
            webbrowser.open(url)


def main() -> None:
    port = _pick_free_port(8765)

    # Start HTTP server FIRST so WebView2 renders cached feeds immediately (<1s) with zero GIL contention
    httpd = ThreadingHTTPServer(("0.0.0.0", port), BultenHandler)
    srv_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    srv_thread.start()

    # Defer heavy background work (RSS refresh & PyTorch TTS pre-warm) until after window & first paint
    def _deferred_boot() -> None:
        import time
        time.sleep(2.5)
        # Enable background notification agent by default on first run if not configured yet
        marker = ROOT / ".bg_autostart_init"
        if not marker.exists():
            try:
                set_windows_autostart(True)
                marker.write_text("1", encoding="utf-8")
            except Exception:
                pass
        STORE.trigger_background_refresh_if_stale()
        STORE.start_auto_refresh_loop(10 * 60)
        time.sleep(2.0)
        preload_in_background()

    threading.Thread(target=_deferred_boot, daemon=True).start()

    url = f"http://127.0.0.1:{port}/"
    icon_path = ROOT / "public" / "icons" / "kupur.ico"

    window = webview.create_window(
        title="KÜPÜR — Bağımsız Medya Masası",
        url=url,
        width=1280,
        height=840,
        min_size=(460, 620),
        background_color="#F4F0E6",
        js_api=_DesktopApi(),
        text_select=True,
    )

    try:
        start_kwargs = {"gui": "edgechromium", "private_mode": False}
        if icon_path.exists():
            start_kwargs["icon"] = str(icon_path)
        webview.start(**start_kwargs)
    except TypeError:
        # Older pywebview signatures may not accept 'icon' on start()
        webview.start(gui="edgechromium", private_mode=False)
    finally:
        try:
            httpd.shutdown()
            httpd.server_close()
        except Exception:
            pass
        # Keep lightweight background sync & notification agent alive after window closes
        if get_windows_autostart():
            ensure_bg_agent_running()


if __name__ == "__main__":
    main()
