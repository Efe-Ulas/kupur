#!/usr/bin/env python3
"""
Builds a self-contained, subdirectory-safe static HTML/PWA deployment ZIP (kupur-web-pwa.zip)
ready to extract into any web hosting directory (e.g. https://www.elyazmalari.com/kupur/).
"""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT / "public"
DEFAULT_OUT = ROOT / "kupur-web-pwa.zip"

HTACCESS_CONTENT = """# KÜPÜR — Subdirectory-safe PWA & Apache/LiteSpeed rules
DirectoryIndex index.html

<IfModule mod_mime.c>
  AddType application/manifest+json .webmanifest
  AddType image/svg+xml .svg
</IfModule>

<IfModule mod_headers.c>
  # Ensure Service Worker, manifest, and entry HTML always check for new releases
  <FilesMatch "^(sw\\.js|manifest\\.webmanifest|index\\.html)$">
    Header set Cache-Control "no-cache, must-revalidate"
  </FilesMatch>
  <FilesMatch "\\.(css|js|png|svg|ico|webp)$">
    Header set Cache-Control "public, max-age=604800"
  </FilesMatch>
</IfModule>
"""


def build_zip(out_path: Path, base_url: str = "") -> tuple[int, int]:
    file_count = 0
    clean_base = base_url.strip().rstrip("/")
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in sorted(PUBLIC_DIR.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(PUBLIC_DIR).as_posix()
            if rel == "index.html" and clean_base:
                html_text = p.read_text(encoding="utf-8")
                html_text = html_text.replace("https://efe-ulas.github.io/kupur", clean_base)
                zf.writestr(rel, html_text.encode("utf-8"))
            else:
                zf.write(p, arcname=rel)
            file_count += 1
        zf.writestr(".htaccess", HTACCESS_CONTENT.encode("utf-8"))
        file_count += 1
    return file_count, out_path.stat().st_size


def main() -> None:
    parser = argparse.ArgumentParser(description="Build deployable static HTML/PWA ZIP for KÜPÜR")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output ZIP path")
    parser.add_argument(
        "--base-url",
        default="https://www.elyazmalari.com/kupur",
        help="Target public URL for Open Graph meta tags inside index.html",
    )
    args = parser.parse_args()
    out_path = Path(args.out).resolve()
    count, size = build_zip(out_path, base_url=args.base_url)
    print(f"Built {out_path.name}: {count} files, {size / 1024:.1f} KB (base_url={args.base_url})")


if __name__ == "__main__":
    main()
