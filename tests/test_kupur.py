#!/usr/bin/env python3
"""Automated unit & security tests for KÜPÜR backend, topic matching, and Cloudflare Worker parity."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

import archive_recovery
import fetcher
import server
import tts_engine

ROOT = Path(__file__).resolve().parent.parent


class TestSecurityAndSSRF(unittest.TestCase):
    def test_blocks_non_http_schemes(self):
        self.assertFalse(fetcher.is_safe_public_url("file:///etc/passwd"))
        self.assertFalse(fetcher.is_safe_public_url("javascript:alert(1)"))
        self.assertFalse(fetcher.is_safe_public_url("ftp://example.com/a"))
        self.assertFalse(fetcher.is_safe_public_url(""))

    def test_blocks_loopback_and_private_ips(self):
        for bad in (
            "http://127.0.0.1:8765/api/health",
            "http://localhost:8765/",
            "http://10.0.0.1/admin",
            "http://192.168.1.1/",
            "http://172.16.0.5/",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]:8765/",
            "http://printer.local/",
        ):
            self.assertFalse(fetcher.is_safe_public_url(bad), f"Should block {bad}")

    def test_allows_public_ip_and_public_host(self):
        self.assertTrue(fetcher.is_safe_public_url("https://1.1.1.1/"))
        with mock.patch("fetcher.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("93.184.216.34", 443))]):
            self.assertTrue(fetcher.is_safe_public_url("https://www.birgun.net/rss/home"))

    def test_blocks_dns_rebinding_to_private_ip(self):
        with mock.patch("fetcher.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("127.0.0.1", 80))]):
            self.assertFalse(fetcher.is_safe_public_url("http://rebind.example.com/"))


class TestTopicMatchingAndSemver(unittest.TestCase):
    def test_strict_acronym_boundaries(self):
        self.assertTrue(server._kw_match("abd senatosu yeni karar aldı", "abd"))
        self.assertTrue(server._kw_match("nato zirvesi başladı", "nato"))
        self.assertFalse(server._kw_match("sabah akşam yürüyüş", "ab"))
        self.assertFalse(server._kw_match("tabanca bulundu", "ab"))

    def test_normal_keyword_prefix_match(self):
        self.assertTrue(server._kw_match("metal işçileri greve çıktı", "grev"))
        self.assertTrue(server._kw_match("filistin halkıyla dayanışma", "filistin"))

    def test_compare_semver(self):
        self.assertEqual(server.compare_semver("1.9.0", "1.8.0"), 1)
        self.assertEqual(server.compare_semver("v1.10.0", "v1.9.9"), 1)
        self.assertEqual(server.compare_semver("1.9.0", "1.9.0"), 0)
        self.assertEqual(server.compare_semver("1.8.0", "1.9.0"), -1)


class TestWorkerAndCatalogIntegrity(unittest.TestCase):
    def test_all_source_hosts_are_allowlisted_in_worker(self):
        cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        m = re.search(r"const ALLOWED_FEED_HOSTS = new Set\(\[(.*?)\]\);", worker_js, re.S)
        self.assertIsNotNone(m, "ALLOWED_FEED_HOSTS not found in rss-proxy.js")
        allowed = set(re.findall(r'"([^"]+)"', m.group(1)))

        missing = []
        for src in cfg["sources"]:
            urls = [src.get("url")] + list(src.get("fallbackUrls") or [])
            for u in urls:
                if not u:
                    continue
                host = (urllib.parse.urlparse(u).hostname or "").lower()
                bare = host[4:] if host.startswith("www.") else host
                if host not in allowed and bare not in allowed:
                    missing.append((src["id"], host))
        self.assertEqual(missing, [], f"Worker ALLOWED_FEED_HOSTS missing: {missing}")

    def test_topics_json_valid(self):
        data = json.loads((ROOT / "public" / "data" / "topics.json").read_text(encoding="utf-8"))
        groups = data.get("groups", [])
        self.assertGreaterEqual(len(groups), 4)
        ids = [t["id"] for g in groups for t in g.get("topics", [])]
        self.assertEqual(len(ids), len(set(ids)), "Duplicate topic IDs found")

    def test_sw_has_push_and_notificationclick(self):
        sw_js = (ROOT / "public" / "sw.js").read_text(encoding="utf-8")
        self.assertIn("addEventListener('push'", sw_js)
        self.assertIn("addEventListener('notificationclick'", sw_js)
        self.assertIn("addEventListener('pushsubscriptionchange'", sw_js)
        self.assertIn("ignoreSearch: true", sw_js)
        # Full offline PWA caching layers: navigation fallback, feeds, articles, media, fonts
        self.assertIn("req.mode === 'navigate'", sw_js)
        self.assertIn("MEDIA_CACHE", sw_js)
        self.assertIn("ARTICLE_CACHE", sw_js)
        self.assertIn("FONT_CACHE", sw_js)
        self.assertIn("'./data/feeds.json'", sw_js)

    def test_pwa_manifest_icons_shortcuts_and_install_guide_complete(self):
        manifest = json.loads((ROOT / "public" / "manifest.webmanifest").read_text(encoding="utf-8"))
        self.assertEqual(manifest.get("display"), "standalone")
        self.assertTrue(manifest.get("id"))
        self.assertGreaterEqual(len(manifest.get("shortcuts", [])), 3)
        purposes = {ic.get("purpose") for ic in manifest.get("icons", [])}
        self.assertIn("any", purposes)
        self.assertIn("maskable", purposes)
        for ic in manifest.get("icons", []):
            rel = str(ic["src"]).lstrip("./")
            self.assertTrue((ROOT / "public" / rel).exists(), f"Missing manifest icon: {rel}")
        self.assertTrue((ROOT / "public" / "icons" / "apple-touch-icon.png").exists())
        self.assertTrue((ROOT / "public" / "icons" / "og-card.png").exists())
        index_html = (ROOT / "public" / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="pwa-install-banner"', index_html)
        self.assertIn('id="install-overlay"', index_html)
        self.assertIn("apple-touch-icon.png", index_html)
        self.assertIn("og-card.png", index_html)
        app_js = (ROOT / "public" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("refreshPwaInstallUi", app_js)
        self.assertIn("openInstallGuide", app_js)
        self.assertIn("saveOfflineArticle", app_js)
        self.assertIn("readOfflineArticle", app_js)
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        self.assertIn('"https://www.elyazmalari.com"', worker_js)
        self.assertIn('"https://elyazmalari.com"', worker_js)

    def test_security_hardening_and_ci_workflows_present(self):
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        for sym in (
            "isAllowedPushEndpoint",
            "checkRateLimit",
            "readJsonLimited",
            "safeFetchAllowed",
            "secretHash",
            "X-Content-Type-Options",
        ):
            self.assertIn(sym, worker_js, f"Missing worker security guard: {sym}")

        index_html = (ROOT / "public" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("onload=", index_html, "Inline onload violates strict CSP script-src 'self'")

        app_js = (ROOT / "public" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("getOrCreateDeviceSecret", app_js)
        # Every window.open must enforce noopener,noreferrer
        for m in re.finditer(r"window\.open\(([^\n]+)\)", app_js):
            self.assertIn("noopener,noreferrer", m.group(1), f"Unsafe window.open: {m.group(0)}")

        build_zip = (ROOT / "build_web_zip.py").read_text(encoding="utf-8")
        self.assertIn("Content-Security-Policy", build_zip)
        self.assertIn("X-Content-Type-Options", build_zip)
        self.assertIn("Options -Indexes", build_zip)
        self.assertIn("0o100644 << 16", build_zip)
        self.assertIn('FilesMatch "^index\\\\.html$"', build_zip)
        self.assertLess(
            build_zip.index("max-age=604800"),
            build_zip.index("no-cache, must-revalidate"),
            "sw.js no-cache rule must come after generic .js 7-day cache rule",
        )
        sw_js = (ROOT / "public" / "sw.js").read_text(encoding="utf-8")
        self.assertIn("k.startsWith('kupur-')", sw_js)
        self.assertIn("isShell", sw_js)
        self.assertIn("pushManager.getSubscription()", app_js)

        sec_yml = (ROOT / ".github" / "workflows" / "security.yml").read_text(encoding="utf-8")
        for tool in ("gitleaks", "bandit", "semgrep", "osv-scanner", "codeql", "unittest"):
            self.assertIn(tool, sec_yml.lower())
        self.assertTrue((ROOT / ".github" / "dependabot.yml").exists())
        apk_yml = (ROOT / ".github" / "workflows" / "build-apk.yml").read_text(encoding="utf-8")
        self.assertIn("permissions:", apk_yml)

    def test_worker_uses_single_cron_kv_key_and_per_batch_bootstrap(self):
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        self.assertIn('const CRON_STATE_KEY = "state:cron"', worker_js)
        self.assertIn("bootstrappedBatches", worker_js)
        self.assertIn("fallbackUrls", worker_js)
        self.assertNotIn("state:batch_cursor", worker_js)
        self.assertNotIn("state:seen_ids", worker_js)

    def test_android_fcm_dedup_and_single_device_id(self):
        fcm_kt = (ROOT / "android-app" / "app" / "src" / "main" / "java" / "com" / "kupur" / "app" / "KupurFirebaseMessagingService.kt").read_text(encoding="utf-8")
        self.assertIn("NotificationHelper.isArticleSeen", fcm_kt)
        self.assertIn("linesJson", fcm_kt)
        notif_kt = (ROOT / "android-app" / "app" / "src" / "main" / "java" / "com" / "kupur" / "app" / "NotificationHelper.kt").read_text(encoding="utf-8")
        self.assertIn("InboxStyle", notif_kt)
        app_js = (ROOT / "public" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("window.KupurAndroid.getDeviceId()", app_js)
        self.assertIn("tryResolvePendingArticleOpen", app_js)
        self.assertIn("drainAndroidBackgroundInbox()", app_js)

    def test_no_false_positive_kongre_or_zaman_in_topics(self):
        data = json.loads((ROOT / "public" / "data" / "topics.json").read_text(encoding="utf-8"))
        by_id = {t["id"]: t for g in data["groups"] for t in g["topics"]}
        # "kongre" must not match ABD on a Turkish accounting congress
        abd_kws = by_id["abd"]["keywords"]
        self.assertFalse(any(server._kw_match("antalya'da muhasebe kongresi masaya yatırılacak", kw) for kw in abd_kws))
        self.assertTrue(any(server._kw_match("abd kongresi yeni bütçeyi onayladı", kw) for kw in abd_kws))
        # "zaman" must not match ekonomi
        eko_kws = by_id["ekonomi-gecim"]["keywords"]
        self.assertFalse(any(server._kw_match("her zaman yanınızdayız", kw) for kw in eko_kws))
        self.assertTrue(any(server._kw_match("emekli maaşına ek zam talebi", kw) for kw in eko_kws))

    def test_worker_clickbait_editorial_pipeline_present(self):
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        for sym in ("isClickbaitHeadline", "fetchArticleLeadText", "rewriteClickbaitWithAi", "curateTopNotifications", "scoreNewsworthiness", "pendingItems"):
            self.assertIn(sym, worker_js)


class TestTurkishTtsPronunciationAndAsyncBridge(unittest.TestCase):
    def test_audio_wav_exact_sentence_acronyms_and_names(self):
        raw = "Başbakanı Gadi Eisenkot'la telefonda İran konusunu görüştüğü belirtildi. Son günlerde ABD'nin İran'a yeniden saldırı başlatacağı konuşuluyor."
        norm = tts_engine.normalize_for_tts(raw, lang="tr")
        self.assertIn("Ayzenkot'la", norm)
        self.assertIn("A Be De'nin", norm)
        self.assertNotIn("ABD'nin", norm)

    def test_turkish_acronyms_units_and_fallback_consonants(self):
        sample = "TBMM'de CHP'li vekiller, TÖP'ün ve DİSK'in çağrısıyla SGK'nın %15 ve 250 TL düzenlemesini, AB'nin BM'ye 10 km mesafedeki TDK kararını eleştirdi."
        norm = tts_engine.normalize_for_tts(sample, lang="tr")
        self.assertIn("Te Be Me Me'de", norm)
        self.assertIn("Ce He Pe'li", norm)
        self.assertIn("Töp'ün", norm)
        self.assertIn("Disk'in", norm)
        self.assertIn("Se Ge Ka'nın", norm)
        self.assertIn("yüzde 15", norm)
        self.assertIn("Türk lirası", norm)
        self.assertIn("A Be'nin", norm)
        self.assertIn("Be Me'ye", norm)
        self.assertIn("10 kilometre", norm)
        self.assertIn("Te De Ka", norm)

    def test_android_non_blocking_async_translate_and_extract(self):
        main_kt = (ROOT / "android-app" / "app" / "src" / "main" / "java" / "com" / "kupur" / "app" / "MainActivity.kt").read_text(encoding="utf-8")
        app_js = (ROOT / "public" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("fun translateAsync(", main_kt)
        self.assertIn("fun extractArticleAsync(", main_kt)
        self.assertIn("A Be De", main_kt)
        self.assertIn("Ayzenkot", main_kt)
        self.assertIn("callAndroidAsync('translateAsync'", app_js)
        self.assertIn("callAndroidAsync('extractArticleAsync'", app_js)


class TestTopOfficialOnlyArchitecture(unittest.TestCase):
    def setUp(self):
        self.cfg = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
        self.sources_by_id = {s["id"]: s for s in self.cfg["sources"]}

    def test_no_google_or_bing_news_in_top_tab_and_schema_complete(self):
        top_sources = [s for s in self.cfg["sources"] if s.get("tab") == "top"]
        self.assertGreaterEqual(len(top_sources), 8)
        for src in top_sources:
            url = str(src.get("url") or "")
            self.assertNotIn("news.google.com", url, f"Third-party Google News found in {src['id']}")
            self.assertNotIn("bing.com", url, f"Third-party Bing News found in {src['id']}")
            self.assertIn("official_sources", src)
            self.assertIn("officialDomains", src)
            self.assertTrue(src.get("source_verified", False))
            for fb in src.get("fallbackUrls") or []:
                self.assertNotIn("news.google.com", fb)

    def test_other_tabs_untouched(self):
        counts = {}
        for s in self.cfg["sources"]:
            counts[s["tab"]] = counts.get(s["tab"], 0) + 1
        self.assertGreaterEqual(counts.get("sol", 0), 20)
        self.assertGreaterEqual(counts.get("turkiye", 0), 12)
        self.assertGreaterEqual(counts.get("yerel", 0), 20)
        self.assertGreaterEqual(counts.get("dunya", 0), 12)

    def test_no_website_area_accepts_official_social_rejects_third_party_news(self):
        src = self.sources_by_id["kampus-cadilari"]
        self.assertIsNone(src.get("website"))
        self.assertEqual(src.get("url"), "")
        # Official Instagram / X / YouTube accepted
        self.assertTrue(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://www.instagram.com/kampus.cadilari/p/ABC123/"}, src
            )
        )
        self.assertTrue(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://x.com/kampuscadilari/status/12345"}, src
            )
        )
        self.assertTrue(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://www.youtube.com/watch?v=abc123"}, src
            )
        )
        # Third-party press mentioning Kampüs Cadıları MUST be rejected
        for third_party in (
            "https://bianet.org/haber/kampus-cadilari-aciklama-yapti-123",
            "https://www.birgun.net/haber/kampus-cadilari-yuruyusu-456",
            "https://news.google.com/rss/articles/CBMi123",
        ):
            self.assertFalse(
                fetcher.is_official_top_item({"tab": "top", "link": third_party}, src),
                f"Should reject third-party link {third_party}",
            )

    def test_verified_top_directory_social_links_and_no_dead_handles(self):
        dir_by_id = {d["id"]: d for d in self.cfg.get("topDirectory", [])}
        # Exact user-verified URLs must be present
        top_urls = {s["url"] for s in dir_by_id["top-parti"]["socials"]}
        self.assertIn("https://www.facebook.com/ToplumsalOzgurlukPartisi/", top_urls)
        self.assertIn("https://www.youtube.com/c/Toplumsal%C3%96zg%C3%BCrl%C3%BCkPartisi/streams", top_urls)
        self.assertIn("https://www.instagram.com/toplumsal.ozgurluk.partisi/", top_urls)
        self.assertIn("https://x.com/tplmslzgrlkprts", top_urls)

        mor_urls = {s["url"] for s in dir_by_id["mor-dayanisma"]["socials"]}
        self.assertIn("https://www.mordayanisma.org/", mor_urls)
        self.assertIn("https://www.instagram.com/mor_dayanisma/", mor_urls)
        self.assertIn("https://www.youtube.com/@mordayanisma", mor_urls)

        kc_urls = {s["url"] for s in dir_by_id["kampus-cadilari"]["socials"]}
        self.assertIn("https://x.com/kampuscadilari", kc_urls)
        self.assertIn("https://www.youtube.com/@kampuscadilari", kc_urls)
        self.assertIn("https://www.instagram.com/kampus.cadilari/", kc_urls)

        ey_urls = {s["url"] for s in dir_by_id["el-yazmalari"]["socials"]}
        self.assertIn("https://x.com/elyazmalaricom", ey_urls)
        self.assertIn("https://www.instagram.com/elyazmalaricom/", ey_urls)
        self.assertIn("https://www.facebook.com/elyazmalari/", ey_urls)

        # Ensure broken/legacy handles are completely gone from sources.json
        raw_sources = (ROOT / "sources.json").read_text(encoding="utf-8")
        for dead in (
            "x.com/toplumsalozgurl\"",
            "instagram.com/toplumsalozgurluk/",
            "x.com/MorDayanismaa",
            "instagram.com/mordayanisma/",
            "x.com/ozgrlkcugenclik",
            "x.com/elyazmalari\"",
            "instagram.com/kampuscadilari/",
            "feministbellek.org",
        ):
            self.assertNotIn(dead, raw_sources, f"Dead/legacy link still present: {dead}")

    def test_youtube_only_area_accepts_youtube_rejects_press(self):
        src = self.sources_by_id["her-yer-cocuk"]
        self.assertTrue(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}, src
            )
        )
        self.assertFalse(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://www.evrensel.net/haber/her-yer-cocuk-atolyesi"}, src
            )
        )

    def test_multi_channel_area_accepts_own_domain_rejects_lookalike(self):
        src = self.sources_by_id["top-parti"]
        self.assertTrue(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://toplumsalozgurluk.org/aciklama-1"}, src
            )
        )
        self.assertFalse(
            fetcher.is_official_top_item(
                {"tab": "top", "link": "https://fake-toplumsalozgurluk.org/aciklama-1"}, src
            )
        )

    def test_unverified_or_empty_area_returns_clean_empty_without_fallback(self):
        fake_unverified = {
            "id": "test-unverified",
            "name": "Test Alan",
            "tab": "top",
            "url": "",
            "source_verified": False,
            "officialDomains": [],
            "official_sources": {},
        }
        items, status = fetcher.fetch_source(fake_unverified)
        self.assertEqual(items, [])
        self.assertTrue(status["ok"])
        self.assertEqual(status["count"], 0)

        # Area with zero RSS/YouTube/Telegram returns clean empty list, never calls Google News
        no_feed_area = {
            "id": "test-social-only",
            "name": "Test Sosyal Alan",
            "tab": "top",
            "url": "",
            "website": None,
            "source_verified": True,
            "officialDomains": [],
            "official_sources": {"instagram": "https://www.instagram.com/test/", "x": "https://x.com/test"},
        }
        with mock.patch("fetcher.fetch_url") as mock_fetch:
            items2, status2 = fetcher.fetch_source(no_feed_area)
            self.assertEqual(items2, [])
            self.assertTrue(status2["ok"])
            mock_fetch.assert_not_called()


class TestSmartArchiveRecoveryEngine(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_cache_path = archive_recovery.ARCHIVE_CACHE_PATH
        archive_recovery.ARCHIVE_CACHE_PATH = Path(self._tmp.name) / ".cache_archive.json"

    def tearDown(self):
        archive_recovery.ARCHIVE_CACHE_PATH = self._orig_cache_path
        self._tmp.cleanup()

    def _long_html(self, title: str, body_topic: str) -> bytes:
        p1 = f"{body_topic} " + "Independent journalists documented key economic and political developments across the region in detail over several weeks. " * 3
        p2 = "Analysts noted that labor unions and civic organizations released joint statements calling for transparency and public oversight across institutions. " * 3
        p3 = "Parliamentary committees reviewed budget documents and diplomatic cables showing prolonged negotiations between regional capitals and international partners. " * 3
        p4 = "Civil society observers emphasized that long-term accountability depends on open access to primary reporting and verifiable public archives. " * 3
        html = f"<html><head><title>{title}</title><meta property='og:title' content='{title}'/></head><body><article><p>{p1}</p><p>{p2}</p><p>{p3}</p><p>{p4}</p></article></body></html>"
        return html.encode("utf-8")

    def test_stage1_original_article_success_and_cache_hit(self):
        url = "https://www.theguardian.com/world/2026/global-labor-report"
        paras = [
            "Workers across European ports organized coordinated actions demanding fair wages, predictable schedules, and safer shifts throughout the quarter according to federation delegates.",
            "Union spokespeople emphasized that inflation and rapid automation pressures require binding collective bargaining protections nationwide across logistics and maritime hubs.",
            "Regional labor federations confirmed that negotiations with transport ministries and port authorities will continue next week under independent public mediation.",
            "Economists tracking supply chains noted that collective agreements in northern ports have historically set wage benchmarks for related manufacturing sectors.",
            "Local solidarity committees announced public forums to share worker testimonies and publish updated safety inspection reports ahead of the next bargaining round.",
            "Independent policy researchers added that coordinated regional negotiations across maritime corridors often reshape national labor standards well beyond the initial port dispute.",
        ]
        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", return_value={"title": "Global Labor Report", "image": "", "paragraphs": paras}) as mock_ext:
            res1 = archive_recovery.recover_article(url, expected_title="Global Labor Report")
            self.assertTrue(res1["ok"])
            self.assertEqual(res1["status"], "full")
            self.assertEqual(res1["sourceType"], "original")
            self.assertEqual(res1["sourceLabel"], "Orijinal Kaynak")
            self.assertFalse(res1["fromCache"])
            self.assertTrue(res1["contentHash"])

            # Second call MUST hit persistent cache without re-fetching
            res2 = archive_recovery.recover_article(url, expected_title="Global Labor Report")
            self.assertTrue(res2["fromCache"])
            self.assertEqual(res2["contentHash"], res1["contentHash"])
            self.assertEqual(mock_ext.call_count, 1)

    def test_stage2_wayback_picks_newest_valid_snapshot(self):
        url = "https://www.nytimes.com/2026/05/climate-summit-agreement"
        cdx_rows = [
            ["timestamp", "original", "statuscode", "mimetype"],
            ["20260501080000", url, "200", "text/html"],
            ["20260503143000", url, "200", "text/html"],
        ]

        def fake_fetch(target, **kwargs):
            if "cdx/search/cdx" in target:
                return json.dumps(cdx_rows).encode("utf-8"), "application/json", target
            if "20260503143000" in target:
                return self._long_html("Climate Summit Agreement Reached", "Climate summit delegates finalized emissions targets."), "text/html", target
            raise RuntimeError("Should prefer newest snapshot first")

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", side_effect=TimeoutError("Origin unreachable")), \
             mock.patch("archive_recovery.fetch_url", side_effect=fake_fetch):
            res = archive_recovery.recover_article(url, expected_title="Climate Summit Agreement")
            self.assertTrue(res["ok"])
            self.assertEqual(res["status"], "full")
            self.assertEqual(res["sourceType"], "wayback")
            self.assertEqual(res["sourceLabel"], "Wayback Archive")
            self.assertEqual(res["archivedAt"], "2026-05-03T14:30:00Z")
            self.assertIn("20260503143000", res["archiveUrl"])

    def test_stage2_rejects_wrong_article_mismatch(self):
        url = "https://www.ft.com/content/12345-europe-energy-crisis"
        cdx_rows = [
            ["timestamp", "original", "statuscode", "mimetype"],
            ["20260504100000", "https://www.ft.com/different-page", "200", "text/html"],
        ]

        def fake_fetch(target, **kwargs):
            if "cdx/search/cdx" in target:
                return json.dumps(cdx_rows).encode("utf-8"), "application/json", target
            if "web.archive.org/web/" in target:
                return self._long_html("Unrelated Cooking Recipe Pasta", "Boil water and add olive oil for Italian pasta."), "text/html", "https://web.archive.org/web/20260504100000/https://www.ft.com/different-page"
            raise TimeoutError("Archive.today timeout")

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", side_effect=TimeoutError("origin down")), \
             mock.patch("archive_recovery.fetch_url", side_effect=fake_fetch):
            res = archive_recovery.recover_article(url, expected_title="Europe Energy Crisis Deepens")
            self.assertNotEqual(res["sourceType"], "wayback")
            self.assertEqual(res["status"], "unavailable")

    def test_stage3_archive_today_and_captcha_skip(self):
        url = "https://www.economist.com/finance/2026/central-banks-shift"

        def fake_fetch_ok(target, **kwargs):
            if "cdx/search/cdx" in target:
                return b"[]", "application/json", target
            if "archive.today" in target:
                return self._long_html("Central Banks Policy Shift", "Central banks signaled cautious adjustments to interest rates."), "text/html", "https://archive.today/xyz99"
            raise RuntimeError("unexpected")

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", side_effect=TimeoutError("origin timeout")), \
             mock.patch("archive_recovery.fetch_url", side_effect=fake_fetch_ok):
            res = archive_recovery.recover_article(url, expected_title="Central Banks Policy Shift")
            self.assertTrue(res["ok"])
            self.assertEqual(res["sourceType"], "archive_today")
            self.assertEqual(res["archiveUrl"], "https://archive.today/xyz99")

        # CAPTCHA on archive.today MUST be skipped cleanly without bypassing
        def fake_fetch_captcha(target, **kwargs):
            if "cdx/search/cdx" in target:
                return b"[]", "application/json", target
            if "archive.today" in target:
                return b"<html><body>Just a moment... cf-challenge captcha verification</body></html>", "text/html", target
            raise RuntimeError("unexpected")

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", side_effect=TimeoutError("origin timeout")), \
             mock.patch("archive_recovery.fetch_url", side_effect=fake_fetch_captcha):
            res_cap = archive_recovery.recover_article(url + "-captcha", expected_title="Central Banks Policy Shift")
            self.assertFalse(res_cap["ok"])
            self.assertEqual(res_cap["status"], "unavailable")

    def test_paywall_stub_never_bypassed_falls_back_honestly_to_partial_or_rss(self):
        url = "https://www.nytimes.com/2026/05/paywalled-analysis"
        paywall_stub = ["Subscribe to continue reading this article. Already a subscriber? Sign in to read."]

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", return_value={"title": "Paywalled Analysis", "image": "", "paragraphs": paywall_stub}), \
             mock.patch("archive_recovery.fetch_url", side_effect=TimeoutError("archive timeout")):
            # Summary-only fallback -> honest partial
            res_partial = archive_recovery.recover_article(
                url,
                expected_title="Paywalled Analysis",
                rss_summary="A concise publisher-supplied summary describing the main diplomatic negotiation outcomes.",
            )
            self.assertTrue(res_partial["ok"])
            self.assertEqual(res_partial["status"], "partial")
            self.assertEqual(res_partial["sourceLabel"], "Kısmi İçerik")

            # Unavailable everywhere -> honest unavailable with 30-min short TTL
            res_unavail = archive_recovery.recover_article(
                url + "-empty",
                expected_title="Paywalled Analysis",
            )
            self.assertFalse(res_unavail["ok"])
            self.assertEqual(res_unavail["status"], "unavailable")
            self.assertEqual(res_unavail["sourceLabel"], "Erişim Sağlanamadı")
            self.assertTrue(archive_recovery._is_cache_fresh(res_unavail, res_unavail["checkedAt"] + 600))
            self.assertFalse(archive_recovery._is_cache_fresh(res_unavail, res_unavail["checkedAt"] + archive_recovery.TTL_FAILED_SEC + 5))

    def test_ft_paywall_teaser_in_wayback_marked_partial_not_full(self):
        url = "https://www.ft.com/content/cuban-drone-programme"
        cdx_rows = [
            ["timestamp", "original", "statuscode", "mimetype"],
            ["20270101213100", url, "200", "text/html"],
        ]
        ft_paywall_html = (
            "<html><head><title>US spy chiefs outline Cuban drone programme</title>"
            "<script type='application/ld+json'>{\"isAccessibleForFree\":false}</script></head>"
            "<body><article>"
            "<p>US intelligence officials briefed lawmakers on Cuban drone developments as political pressure mounted in Washington over recent strikes.</p>"
            "<p>The closed-door assessment comes amid growing scrutiny from congressional committees over the legal basis for military operations.</p>"
            "<p>Try unlimited access to Financial Times with Standard Digital. Already have an account? Log in to continue reading.</p>"
            "</article></body></html>"
        ).encode("utf-8")

        def fake_fetch(target, **kwargs):
            if "cdx/search/cdx" in target:
                return json.dumps(cdx_rows).encode("utf-8"), "application/json", target
            if "web.archive.org/web/" in target:
                return ft_paywall_html, "text/html", target
            raise TimeoutError("archive.today skipped")

        with mock.patch("archive_recovery.is_safe_public_url", return_value=True), \
             mock.patch("archive_recovery.extract_article_text", side_effect=TimeoutError("origin paywall")), \
             mock.patch("archive_recovery.fetch_url", side_effect=fake_fetch):
            res = archive_recovery.recover_article(url, expected_title="US spy chiefs outline Cuban drone programme")
            self.assertTrue(res["ok"])
            self.assertEqual(res["status"], "partial")
            self.assertEqual(res["sourceLabel"], "Kısmi İçerik")
            self.assertNotIn("Try unlimited access", " ".join(res["paragraphs"]))

    def test_cross_platform_v2_symbols_present(self):
        kt_archive = (ROOT / "android-app" / "app" / "src" / "main" / "java" / "com" / "kupur" / "app" / "ArchiveRecoveryEngine.kt").read_text(encoding="utf-8")
        kt_feed = (ROOT / "android-app" / "app" / "src" / "main" / "java" / "com" / "kupur" / "app" / "FeedEngine.kt").read_text(encoding="utf-8")
        worker_js = (ROOT / "cloudflare-worker" / "rss-proxy.js").read_text(encoding="utf-8")
        app_js = (ROOT / "public" / "js" / "app.js").read_text(encoding="utf-8")
        self.assertIn("fun recoverArticleJson(", kt_archive)
        self.assertIn("isOfficialTopItem", kt_feed)
        self.assertIn("sanitizeCachedTopItems", kt_feed)
        self.assertIn('path === "/article"', worker_js)
        self.assertIn("recoverArticleWorker", worker_js)
        self.assertIn("isOfficialTopItemClient", app_js)
        self.assertIn("renderReaderRecoveryBar", app_js)
        self.assertIn("autoRecoverInReader", app_js)
        self.assertIn("cleanTrackingParams", app_js)
        self.assertIn("buildArchiveOpenUrl", app_js)
        self.assertIn("isPartialReaderContent", app_js)
        self.assertIn("normalizeRecoveryCompleteness", app_js)
        self.assertIn("parseHtmlListingInBrowser", app_js)
        self.assertIn("art.tab === 'dunya'", app_js)

    def test_utf8_url_encoding_and_html_listing_parser(self):
        encoded = fetcher._encode_url_for_urllib(
            "https://www.dw.com/tr/almanya-da-2027-de-maaş-ve-aile-yardımlarında/a-75341219"
        )
        self.assertIn("maa%C5%9F", encoded)
        self.assertTrue(encoded.isascii())

        sample_html = """
        <html><body>
          <nav><a href="/kategori/gundem">Gündem Haberleri ve Dosyalar</a></nav>
          <a href="javascript:;">' + data[i].city_name + '</a>
          <a href="/2027/01/trump-1954-tarihli-komunist-kontrol-yasasini-raftan-indirdi-759366">
            <img src="https://sendika.org/img/a.jpg" />
            Trump, 1954 tarihli Komünist Kontrol Yasası'nı raftan indirdi
          </a>
          <a href="/2027/01/isciler-grev-cadirinda-bulustu-759367">İşçiler grev çadırında bir araya geldi 01.01.2027 14:14</a>
        </body></html>
        """
        src = {"id": "sendika-org", "name": "Sendika.Org", "tab": "sol", "tag": "Emek & Direniş", "lang": "tr"}
        items = fetcher._parse_html_listing(sample_html, "https://sendika.org/", src)
        self.assertEqual(len(items), 2)
        self.assertEqual(
            items[0]["link"],
            "https://sendika.org/2027/01/trump-1954-tarihli-komunist-kontrol-yasasini-raftan-indirdi-759366",
        )
        self.assertNotIn("01.01.2027", items[1]["title"])
        self.assertEqual(items[0]["image"], "https://sendika.org/img/a.jpg")
        index_html = (ROOT / "public" / "index.html").read_text(encoding="utf-8")
        self.assertIn('id="reader-open-archive-btn"', index_html)
        self.assertIn('target="_blank" rel="noopener noreferrer"', index_html)


if __name__ == "__main__":
    unittest.main()
