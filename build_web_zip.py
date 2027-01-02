#!/usr/bin/env python3
"""
Builds a self-contained, subdirectory-safe static HTML/PWA deployment ZIP (kupur-web-pwa.zip)
ready to extract into any web hosting directory (e.g. https://kupur.elyazmalari.com/).
"""

from __future__ import annotations

import argparse
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT / "public"
DEFAULT_OUT = ROOT / "kupur-web-pwa.zip"

HTACCESS_CONTENT = """# KÜPÜR — Subdirectory-safe PWA & Hardened Security Headers (Apache / LiteSpeed)
DirectoryIndex index.html
Options -Indexes

<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteCond %{HTTPS} off
  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]
</IfModule>

<IfModule mod_mime.c>
  AddType application/manifest+json .webmanifest
  AddType image/svg+xml .svg
</IfModule>

<IfModule mod_headers.c>
  # Security hardening headers (XSS, clickjacking, MIME sniffing & referrer isolation)
  Header always set X-Content-Type-Options "nosniff"
  Header always set X-Frame-Options "DENY"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  Header always set Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()"

  <FilesMatch "\\.(css|js|png|svg|ico|webp)$">
    Header set Cache-Control "public, max-age=604800"
  </FilesMatch>
  # Must come AFTER the generic .js rule above, otherwise sw.js gets the 7-day cache
  <FilesMatch "^(sw\\.js|manifest\\.webmanifest|index\\.html)$">
    Header set Cache-Control "no-cache, must-revalidate"
  </FilesMatch>

  # CSP only on index.html: a CSP header on sw.js would block its cross-origin image/font fetches
  <FilesMatch "^index\\.html$">
    Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https: http:; media-src 'self' https: blob:; connect-src 'self' https://kupur-rss-proxy.efecanaz36.workers.dev https://api.github.com https://translate.googleapis.com https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  </FilesMatch>
</IfModule>
"""


def _add(zf: zipfile.ZipFile, name: str, data: bytes) -> None:
    # Enforce 0644 Unix permissions so Linux shared hosting (Apache/LiteSpeed) never returns 403 Forbidden
    info = zipfile.ZipInfo(name, date_time=time.localtime()[:6])
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o100644 << 16
    zf.writestr(info, data, compresslevel=9)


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
                _add(zf, rel, html_text.encode("utf-8"))
            else:
                _add(zf, rel, p.read_bytes())
            file_count += 1
        _add(zf, ".htaccess", HTACCESS_CONTENT.encode("utf-8"))
        file_count += 1
    return file_count, out_path.stat().st_size


def main() -> None:
    parser = argparse.ArgumentParser(description="Build deployable static HTML/PWA ZIP for KÜPÜR")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output ZIP path")
    parser.add_argument(
        "--base-url",
        default="https://kupur.elyazmalari.com",
        help="Target public URL for Open Graph meta tags inside index.html",
    )
    args = parser.parse_args()
    out_path = Path(args.out).resolve()
    count, size = build_zip(out_path, base_url=args.base_url)
    print(f"Built {out_path.name}: {count} files, {size / 1024:.1f} KB (base_url={args.base_url})")


if __name__ == "__main__":
    main()
