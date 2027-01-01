#!/usr/bin/env python3
"""
KÜPÜR — Hafif Windows Arka Plan Senkronizasyon ve Bildirim Ajanı.
Pencere kapalıyken bile haber akışını arka planda yeniler, seçili konularda yeni haber
geldiğinde yerel Windows bildirimi gönderir ve GitHub'daki yeni sürümleri denetler.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server import (
    APP_VERSION,
    CACHE_PATH,
    SOURCES_PATH,
    _notify_background_matches,
    check_github_update,
    send_windows_toast,
)
from fetcher import fetch_all_sources, load_sources_config

STATE_PATH = ROOT / ".bg_agent_state.json"
FEED_INTERVAL_SEC = 10 * 60       # 10 minutes
UPDATE_INTERVAL_SEC = 30 * 60     # 30 minutes


def _acquire_single_instance_mutex() -> object | None:
    if os.name != "nt":
        return True
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.CreateMutexW(None, False, "Local\\KupurBackgroundSyncAgent_v1")
        ERROR_ALREADY_EXISTS = 183
        if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
            return None
        return handle
    except Exception:
        return True


def _load_state() -> dict:
    try:
        if STATE_PATH.exists():
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _save_state(st: dict) -> None:
    try:
        tmp = STATE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(st, ensure_ascii=False), encoding="utf-8")
        tmp.replace(STATE_PATH)
    except Exception:
        pass


def _load_cached_ids() -> set[str]:
    try:
        if CACHE_PATH.exists():
            data = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
            return {str(it.get("id")) for it in data.get("items", []) if it.get("id")}
    except Exception:
        pass
    return set()


def _is_desktop_window_active() -> bool:
    if os.name != "nt":
        return False
    try:
        import ctypes
        SYNCHRONIZE = 0x00100000
        handle = ctypes.windll.kernel32.OpenMutexW(SYNCHRONIZE, False, "Local\\KupurDesktopWindowActive_v1")
        if handle:
            ctypes.windll.kernel32.CloseHandle(handle)
            return True
    except Exception:
        pass
    return False


def _refresh_once() -> None:
    if _is_desktop_window_active():
        return
    prev_ids = _load_cached_ids()
    cfg = load_sources_config(SOURCES_PATH)
    data = fetch_all_sources(cfg, max_workers=14)
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(CACHE_PATH)
    _notify_background_matches(prev_ids, data.get("items", []))
    st = _load_state()
    st["lastFeedSyncAt"] = int(time.time())
    st["lastFeedStatus"] = "ok"
    st["lastFeedError"] = ""
    _save_state(st)


def _check_update_once() -> None:
    st = _load_state()
    info = check_github_update(force=True)
    if info.get("ok") and info.get("hasUpdate"):
        tag = str(info.get("tagName") or "")
        if tag and st.get("notifiedUpdateTag") != tag:
            st["notifiedUpdateTag"] = tag
            _save_state(st)
            send_windows_toast(
                f"KÜPÜR Yeni Sürüm Hazır ({tag})",
                f"Mevcut: v{APP_VERSION} → Yeni: {tag}. Güncellemek için KÜPÜR'ü açın.",
            )


def main() -> None:
    mutex = _acquire_single_instance_mutex()
    if mutex is None:
        return

    # Brief initial pause so launching right after window close doesn't spike CPU
    time.sleep(8)
    last_feed = CACHE_PATH.stat().st_mtime if CACHE_PATH.exists() else 0.0
    last_update = 0.0

    while True:
        now = time.time()
        if now - last_feed >= FEED_INTERVAL_SEC:
            try:
                _refresh_once()
            except Exception as exc:
                st = _load_state()
                st["lastFeedSyncAt"] = int(time.time())
                st["lastFeedStatus"] = "error"
                st["lastFeedError"] = str(exc)[:240]
                _save_state(st)
            last_feed = time.time()

        if now - last_update >= UPDATE_INTERVAL_SEC:
            try:
                _check_update_once()
            except Exception:
                pass
            last_update = time.time()

        time.sleep(60)


if __name__ == "__main__":
    main()
