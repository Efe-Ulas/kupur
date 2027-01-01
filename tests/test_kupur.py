#!/usr/bin/env python3
"""Automated unit & security tests for KÜPÜR backend, topic matching, and Cloudflare Worker parity."""

from __future__ import annotations

import json
import re
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

import fetcher
import server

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


if __name__ == "__main__":
    unittest.main()
