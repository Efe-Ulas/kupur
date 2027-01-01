package com.kupur.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.GZIPInputStream

/**
 * Smart Archive & Article Recovery Engine (Android native).
 * 5-stage ethical recovery pipeline (ZERO paywall/CAPTCHA bypass):
 *  1) Original source (FeedEngine.extractArticleJson)
 *  2) Internet Archive Wayback Machine (CDX API -> newest valid 200 snapshot + title verification)
 *  3) archive.today (terms-compliant check; skips immediately on 403/429/CAPTCHA)
 *  4) Publisher RSS full content fallback
 *  5) Honest partial / unavailable result with original link
 * Persistent TTL cache (7d full / 24h partial / 30m failed) + in-flight dedup.
 */
class ArchiveRecoveryEngine(private val context: Context, private val feedEngine: FeedEngine) {

    companion object {
        private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        private const val CACHE_FILE = "archive_recovery_cache.json"
        private const val TTL_FULL_MS = 7L * 24 * 3600 * 1000
        private const val TTL_PARTIAL_MS = 24L * 3600 * 1000
        private const val TTL_FAILED_MS = 30L * 60 * 1000

        private val PAYWALL_STUB_RE = Regex(
            "(subscribe to continue|already a subscriber|already have an account|sign in to read|log in to continue|create a free account|register for free|this article is for subscribers|unlock this article|continue reading with|try unlimited access|unlimited access to|digital subscription|standard digital|print \\+ digital|unlock the editor.?s digest|explore more offers|become a subscriber|keep reading|read the full story|for full access|subscription required|abone olarak okuyun|okumaya devam etmek için|üye girişi yapın|per month for|cancel anytime|manage cookies|accept all cookies)",
            RegexOption.IGNORE_CASE
        )
        private val PAYWALL_HTML_MARKER_RE = Regex(
            "(barrier-wrapper|paywall-barrier|o-banner--marketing|ft-subscription|subscribe to unlock|subscribe to continue reading|already a subscriber|unlock this article|try unlimited access|register to continue reading|regwall|metered-paywall|piano-offer|\"isAccessibleForFree\"\\s*:\\s*(?:false|\"false\"))",
            RegexOption.IGNORE_CASE
        )
        private val TRUNCATION_TAIL_RE = Regex(
            "(?:\\.\\.\\.|…|\\[\\.\\.\\.\\]|\\[…\\]|\\bread more\\b|\\bcontinue reading\\b|\\bdevamını oku\\b|\\bhaberin devamı\\b)\\s*[.!?»›↗]*\\s*$",
            RegexOption.IGNORE_CASE
        )
        private val CAPTCHA_RE = Regex(
            "(captcha|cf-challenge|checking your browser|are you a robot|human verification|just a moment|recaptcha|hcaptcha)",
            RegexOption.IGNORE_CASE
        )
        private val inflightLocks = ConcurrentHashMap<String, Any>()
    }

    fun recoverArticleJson(
        url: String,
        expectedTitle: String = "",
        rssContent: String = "",
        rssSummary: String = "",
        force: Boolean = false
    ): String {
        val cleanUrl = url.trim()
        if (!cleanUrl.startsWith("http://", true) && !cleanUrl.startsWith("https://", true)) {
            return buildResultJson(
                ok = false, status = "unavailable", sourceType = "unavailable",
                sourceLabel = "Erişim Sağlanamadı", originalUrl = cleanUrl,
                message = "Geçersiz adres."
            ).toString()
        }

        val key = "v2:" + sha1Hex(cleanUrl).take(20)
        val lockObj = inflightLocks.computeIfAbsent(key) { Any() }

        return synchronized(lockObj) {
            try {
                val now = System.currentTimeMillis()
                val cache = loadCache()
                if (!force) {
                    val cached = cache.optJSONObject(key)
                    if (cached != null && isCacheFresh(cached, now)) {
                        return@synchronized JSONObject(cached.toString()).put("fromCache", true).toString()
                    }
                }

                var partialBest: JSONObject? = null
                var result: JSONObject? = null

                // Stage 1: Original Source
                val st1 = stage1Original(cleanUrl, expectedTitle)
                if (st1 != null && st1.optString("status") == "full") {
                    result = st1
                } else {
                    if (st1 != null) partialBest = st1

                    // Stage 2: Wayback Machine (CDX API)
                    val st2 = stage2Wayback(cleanUrl, expectedTitle)
                    if (st2 != null && st2.optString("status") == "full") {
                        result = st2
                    } else {
                        if (st2 != null && partialBest == null) partialBest = st2

                        // Stage 3: archive.today (terms-compliant check; skips immediately on CAPTCHA/block)
                        val st3 = stage3ArchiveToday(cleanUrl, expectedTitle)
                        if (st3 != null && st3.optString("status") == "full") {
                            result = st3
                        } else {
                            if (st3 != null && partialBest == null) partialBest = st3

                            // Stage 4: RSS open content fallback
                            val st4 = stage4RssOpen(cleanUrl, expectedTitle, rssContent, rssSummary)
                            result = when {
                                st4 != null && st4.optString("status") == "full" -> st4
                                partialBest != null -> partialBest
                                st4 != null -> st4
                                else -> buildResultJson(
                                    ok = false,
                                    status = "unavailable",
                                    sourceType = "unavailable",
                                    sourceLabel = "Erişim Sağlanamadı",
                                    originalUrl = cleanUrl,
                                    title = expectedTitle,
                                    message = "Tam metne erişilemedi (abonelik kısıtı veya geçici erişim engeli). Orijinal siteden açabilirsiniz."
                                )
                            }
                        }
                    }
                }

                val finalObj = result!!
                finalObj.put("checkedAt", now)
                finalObj.put("contentHash", contentHash(finalObj.optJSONArray("paragraphs")))
                finalObj.put("fromCache", false)

                cache.put(key, finalObj)
                saveCache(cache)
                finalObj.toString()
            } finally {
                inflightLocks.remove(key)
            }
        }
    }

    private fun stage1Original(url: String, expectedTitle: String): JSONObject? {
        return try {
            val raw = JSONObject(feedEngine.extractArticleJson(url))
            val paras = filterPaywallParas(raw.optJSONArray("paragraphs"))
            if (paras.isEmpty()) return null
            val isFull = isSubstantive(paras)
            buildResultJson(
                ok = true,
                status = if (isFull) "full" else "partial",
                sourceType = "original",
                sourceLabel = if (isFull) "Orijinal Kaynak" else "Kısmi İçerik",
                originalUrl = url,
                title = expectedTitle,
                paragraphs = paras
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun stage2Wayback(url: String, expectedTitle: String): JSONObject? {
        val encUrl = URLEncoder.encode(url, "UTF-8")
        val cdxUrl = "https://web.archive.org/cdx/search/cdx?url=$encUrl&output=json&fl=timestamp,original,statuscode,mimetype&filter=statuscode:200&filter=mimetype:text/html&collapse=timestamp:6&limit=-5"
        val rows = try {
            val raw = httpGet(cdxUrl, 6000, 128 * 1024)
            JSONArray(raw)
        } catch (_: Exception) {
            return null
        }
        if (rows.length() < 2) return null

        for (i in rows.length() - 1 downTo maxOf(1, rows.length() - 3)) {
            val row = rows.optJSONArray(i) ?: continue
            val ts = row.optString(0)
            val orig = row.optString(1)
            if (ts.length < 14 || !orig.startsWith("http")) continue
            val snapRaw = "https://web.archive.org/web/${ts}id_/$orig"
            val snapView = "https://web.archive.org/web/$ts/$orig"
            try {
                val html = httpGet(snapRaw, 7500, 1500 * 1024)
                if (CAPTCHA_RE.containsMatchIn(html.take(4000))) continue
                val extracted = JSONObject(feedEngine.extractParagraphsFromHtml(html))
                val paras = filterPaywallParas(extracted.optJSONArray("paragraphs"))
                if (paras.isEmpty()) continue
                val pgTitle = extracted.optString("title")
                if (!matchesExpected(expectedTitle, pgTitle, paras, url, snapRaw)) continue
                val isFull = isSubstantive(paras, html)
                return buildResultJson(
                    ok = true,
                    status = if (isFull) "full" else "partial",
                    sourceType = if (isFull) "wayback" else "partial",
                    sourceLabel = if (isFull) "Wayback Archive" else "Kısmi İçerik",
                    originalUrl = url,
                    archiveUrl = snapView,
                    archivedAt = formatWaybackTs(ts),
                    title = pgTitle.ifBlank { expectedTitle },
                    paragraphs = paras
                )
            } catch (_: Exception) {
                continue
            }
        }
        return null
    }

    private fun stage3ArchiveToday(url: String, expectedTitle: String): JSONObject? {
        val probeUrl = "https://archive.today/newest/${URLEncoder.encode(url, "UTF-8")}"
        return try {
            val (html, finalUrl) = httpGetWithFinalUrl(probeUrl, 4500, 1024 * 1024)
            if (CAPTCHA_RE.containsMatchIn(html.take(5000))) return null
            val extracted = JSONObject(feedEngine.extractParagraphsFromHtml(html))
            val paras = filterPaywallParas(extracted.optJSONArray("paragraphs"))
            if (paras.isEmpty()) return null
            val pgTitle = extracted.optString("title")
            if (!matchesExpected(expectedTitle, pgTitle, paras, url, finalUrl)) return null
            val isFull = isSubstantive(paras, html)
            buildResultJson(
                ok = true,
                status = if (isFull) "full" else "partial",
                sourceType = if (isFull) "archive_today" else "partial",
                sourceLabel = if (isFull) "Archive.today" else "Kısmi İçerik",
                originalUrl = url,
                archiveUrl = finalUrl,
                title = pgTitle.ifBlank { expectedTitle },
                paragraphs = paras
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun stage4RssOpen(url: String, expectedTitle: String, rssContent: String, rssSummary: String): JSONObject? {
        val src = if (rssContent.trim().length >= 120) rssContent.trim() else rssSummary.trim()
        if (src.isBlank()) return null
        val paras = src.split(Regex("\\n+"))
            .map { it.trim() }
            .filter { it.length >= 28 && !PAYWALL_STUB_RE.containsMatchIn(it) }
            .take(45)
        if (paras.isEmpty()) return null
        val isFull = isSubstantive(paras)
        return buildResultJson(
            ok = true,
            status = if (isFull) "full" else "partial",
            sourceType = if (isFull) "rss_open" else "partial",
            sourceLabel = if (isFull) "Alternatif Açık Erişim" else "Kısmi İçerik",
            originalUrl = url,
            title = expectedTitle,
            paragraphs = paras
        )
    }

    private fun filterPaywallParas(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i).trim()
            if (s.isNotBlank() && !PAYWALL_STUB_RE.containsMatchIn(s)) out.add(s)
        }
        return out
    }

    private fun isSubstantive(paras: List<String>, htmlHint: String = ""): Boolean {
        if (paras.isEmpty()) return false
        val total = paras.sumOf { it.length }
        if (TRUNCATION_TAIL_RE.containsMatchIn(paras.last().trim()) && total < 1500) return false
        if (htmlHint.isNotBlank() && PAYWALL_HTML_MARKER_RE.containsMatchIn(htmlHint)) {
            return paras.size >= 6 && total >= 1800
        }
        return (paras.size >= 4 && total >= 900) || (paras.size >= 3 && total >= 1100)
    }

    private fun tokenize(s: String): Set<String> {
        return Regex("[a-zA-ZçğıöşüÇĞİÖŞÜ0-9]{4,}")
            .findAll(s.lowercase(Locale("tr", "TR")))
            .map { it.value }
            .filterNot { it in setOf("that", "this", "with", "from", "have", "will", "about", "after", "için", "olan", "olarak", "daha", "sonra") }
            .toSet()
    }

    private fun matchesExpected(expectedTitle: String, pgTitle: String, paras: List<String>, origUrl: String, fetchedUrl: String): Boolean {
        if (expectedTitle.isBlank()) return true
        val exp = tokenize(expectedTitle)
        if (exp.size < 2) return true
        val cand = tokenize("$pgTitle ${paras.take(2).joinToString(" ")}")
        val overlap = exp.intersect(cand).size
        if (overlap >= maxOf(1, minOf(2, exp.size / 2))) return true
        val origPath = try { URL(origUrl).path.lowercase(Locale.US).trim('/') } catch (_: Exception) { "" }
        return origPath.length > 12 && fetchedUrl.lowercase(Locale.US).contains(origPath)
    }

    private fun formatWaybackTs(ts: String): String {
        return if (ts.length >= 14) {
            "${ts.substring(0, 4)}-${ts.substring(4, 6)}-${ts.substring(6, 8)}T${ts.substring(8, 10)}:${ts.substring(10, 12)}:${ts.substring(12, 14)}Z"
        } else ""
    }

    private fun httpGet(urlStr: String, timeoutMs: Int, maxBytes: Int): String =
        httpGetWithFinalUrl(urlStr, timeoutMs, maxBytes).first

    private fun httpGetWithFinalUrl(urlStr: String, timeoutMs: Int, maxBytes: Int): Pair<String, String> {
        val safeUrl = try {
            val u = URL(urlStr.trim())
            URI(u.protocol, u.userInfo, u.host, u.port, u.path, u.query, null).toASCIIString()
        } catch (_: Exception) {
            urlStr.trim()
        }
        val conn = (URL(safeUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs.coerceAtMost(5000)
            readTimeout = timeoutMs
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", UA)
            setRequestProperty("Accept", "text/html,application/xhtml+xml,application/json,*/*;q=0.8")
            setRequestProperty("Accept-Language", "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7")
            setRequestProperty("Sec-Fetch-Dest", "document")
            setRequestProperty("Sec-Fetch-Mode", "navigate")
            setRequestProperty("Sec-Fetch-Site", "none")
            setRequestProperty("Upgrade-Insecure-Requests", "1")
        }
        return try {
            if (conn.responseCode !in 200..299) throw RuntimeException("HTTP ${conn.responseCode}")
            val finalUrl = conn.url.toString()
            val rawBytes = conn.inputStream.use { inp ->
                val buf = ByteArray(maxBytes)
                var total = 0
                while (total < maxBytes) {
                    val n = inp.read(buf, total, maxBytes - total)
                    if (n <= 0) break
                    total += n
                }
                buf.copyOf(total)
            }
            val isGzip = (rawBytes.size >= 2 && rawBytes[0] == 0x1f.toByte() && rawBytes[1] == 0x8b.toByte()) ||
                (conn.contentEncoding ?: "").contains("gzip", ignoreCase = true)
            val body = if (isGzip) {
                GZIPInputStream(ByteArrayInputStream(rawBytes)).bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                String(rawBytes, Charsets.UTF_8)
            }
            body to finalUrl
        } finally {
            conn.disconnect()
        }
    }

    private fun buildResultJson(
        ok: Boolean,
        status: String,
        sourceType: String,
        sourceLabel: String,
        originalUrl: String,
        archiveUrl: String = "",
        archivedAt: String = "",
        title: String = "",
        paragraphs: List<String> = emptyList(),
        message: String = ""
    ): JSONObject {
        val pArr = JSONArray()
        for (p in paragraphs) pArr.put(p)
        return JSONObject()
            .put("ok", ok)
            .put("status", status)
            .put("sourceType", sourceType)
            .put("sourceLabel", sourceLabel)
            .put("originalUrl", originalUrl)
            .put("archiveUrl", archiveUrl)
            .put("archivedAt", archivedAt)
            .put("title", title)
            .put("paragraphs", pArr)
            .put("message", message)
    }

    private fun isCacheFresh(entry: JSONObject, now: Long): Boolean {
        val checked = entry.optLong("checkedAt", 0L)
        val status = entry.optString("status", "unavailable")
        val ttl = when (status) {
            "full" -> TTL_FULL_MS
            "partial" -> TTL_PARTIAL_MS
            else -> TTL_FAILED_MS
        }
        return (now - checked) < ttl
    }

    private fun loadCache(): JSONObject {
        val f = File(context.filesDir, CACHE_FILE)
        if (!f.exists() || f.length() < 2) return JSONObject()
        return try { JSONObject(f.readText(Charsets.UTF_8)) } catch (_: Exception) { JSONObject() }
    }

    private fun saveCache(obj: JSONObject) {
        try {
            val f = File(context.filesDir, CACHE_FILE)
            val tmp = File(context.filesDir, "$CACHE_FILE.tmp")
            tmp.writeText(obj.toString(), Charsets.UTF_8)
            tmp.renameTo(f)
        } catch (_: Exception) {
        }
    }

    private fun contentHash(arr: JSONArray?): String {
        if (arr == null || arr.length() == 0) return ""
        val sb = StringBuilder()
        for (i in 0 until arr.length()) sb.append(arr.optString(i)).append('\n')
        return sha256Hex(sb.toString()).take(24)
    }

    private fun sha1Hex(input: String): String {
        val md = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
        return md.joinToString("") { "%02x".format(it) }
    }

    private fun sha256Hex(input: String): String {
        val md = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return md.joinToString("") { "%02x".format(it) }
    }
}
