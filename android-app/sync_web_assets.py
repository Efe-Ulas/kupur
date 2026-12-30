#!/usr/bin/env python3
"""Copies KÜPÜR web UI and sources.json into android-app/app/src/main/assets/www/ before APK build."""

from __future__ import annotations

import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_PUBLIC = ROOT / "public"
SRC_SOURCES = ROOT / "sources.json"
DST_WWW = ROOT / "android-app" / "app" / "src" / "main" / "assets" / "www"


def main() -> None:
    if DST_WWW.exists():
        shutil.rmtree(DST_WWW)
    shutil.copytree(SRC_PUBLIC, DST_WWW)
    shutil.copy2(SRC_SOURCES, DST_WWW / "sources.json")
    print(f"Synced web assets -> {DST_WWW}")


if __name__ == "__main__":
    main()
