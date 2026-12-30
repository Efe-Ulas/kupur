#!/usr/bin/env python3
"""
Builds static public/data/feeds.json snapshot for offline startup and 24/7 GitHub Pages PWA hosting.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fetcher import fetch_all_sources, load_sources_config

ROOT = Path(__file__).resolve().parent
SOURCES_PATH = ROOT / "sources.json"
OUT_PATH = ROOT / "public" / "data" / "feeds.json"


def main() -> int:
    cfg = load_sources_config(SOURCES_PATH)
    data = fetch_all_sources(cfg)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)

    ok_count = sum(1 for s in data["sourceStatus"] if s["ok"])
    total = len(data["sourceStatus"])
    print(f"Saved {len(data['items'])} items from {ok_count}/{total} sources -> {OUT_PATH}")
    for st in data["sourceStatus"]:
        mark = "OK  " if st["ok"] else "FAIL"
        info = f"{st['count']:2d} haber" if st["ok"] else st["error"]
        print(f"  [{mark}] [{st['tab']:7}] {st['name']:28} {info}")
    return 0 if ok_count > 0 else 1


if __name__ == "__main__":
    sys.exit(main())
