package com.kupur.app

import android.content.Context
import android.os.Build
import android.text.Html
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory
import java.io.File
import java.io.StringReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.Future

/**
 * Standalone Android RSS / Atom / YouTube aggregator + HD image upgrader + Turkish translator.
 * Supports instant cache-first startup (stale-while-revalidate) and clean HTML entity decoding.
 */
class FeedEngine(private val context: Context) {

    companion object {
        private const val UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 KupurApp/1.6"
        private const val CACHE_FILE = "feeds_cache.json"
        private const val IMAGE_CACHE_FILE = "images_cache.json"
        private const val CACHE_TTL_MS = 10 * 60 * 1000L
        private const val MAX_ITEMS_PER_SOURCE = 20
        private val RFC822_FORMATS = listOf(
            "EEE, dd MMM yyyy HH:mm:ss Z",
            "EEE, dd MMM yyyy HH:mm:ss zzz",
            "dd MMM yyyy HH:mm:ss Z",
            "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd HH:mm:ss"
        )
        private val BOILERPLATE_RE = Regex(
            "(kaydetmek için giriş yap|uygulamasını indirdiniz mi|whatsapp.{0,20}takip edin|gelişmelerden anında haberdar|çerez politikası|abone ol|tüm hakları saklıdır)",
            RegexOption.IGNORE_CASE
        )
    }

    /** Returns cached or bundled feeds immediately (<40ms) so the app opens with zero loading screen wait. */
    fun getCachedFeedsOnly(): String {
        val cache = File(context.filesDir, CACHE_FILE)
        if (cache.exists() && cache.length() > 200) {
            try {
                return cache.readText(Charsets.UTF_8)
            } catch (_: Exception) {
            }
        }
        return readAssetText("www/data/feeds.json")
    }

    fun isCacheStale(): Boolean {
        val cache = File(context.filesDir, CACHE_FILE)
        if (!cache.exists() || cache.length() <= 200) return true
        return (System.currentTimeMillis() - cache.lastModified()) > CACHE_TTL_MS
    }

    /** Fetches live feeds on a background thread and updates local cache atomically. */
    fun refreshFromInternetAndCache(): Boolean {
        return try {
            val (prevTr, prevImgs) = loadPreviousCacheMaps()
            val fresh = fetchAllFromInternet(prevTr, prevImgs)
            val cache = File(context.filesDir, CACHE_FILE)
            val tmp = File(context.filesDir, "$CACHE_FILE.tmp")
            tmp.writeText(fresh, Charsets.UTF_8)
            tmp.renameTo(cache)
            true
        } catch (e: Exception) {
            Log.w("KupurFeed", "refreshFromInternetAndCache failed: ${e.message}")
            false
        }
    }

    /**
     * Lightweight RSS-only scan designed for WorkManager background alerts (~3-5s):
     * skips og:image HTML probing and Google Translate calls, respects disabled sources & cancellation.
     */
    fun fetchRssOnlyForAlerts(
        disabledSources: Set<String> = emptySet(),
        isStopped: () -> Boolean = { false }
    ): List<JSONObject> {
        val config = JSONObject(readAssetText("www/sources.json"))
        val sources = config.getJSONArray("sources")
        val pool = Executors.newFixedThreadPool(12)
        return try {
            val futures = mutableListOf<Future<List<JSONObject>>>()
            for (i in 0 until sources.length()) {
                if (isStopped()) break
                val src = sources.getJSONObject(i)
                val sid = src.optString("id")
                if (disabledSources.contains(sid)) continue
                futures.add(pool.submit<List<JSONObject>> {
                    if (isStopped()) emptyList() else fetchSource(src).first
                })
            }
            val collected = mutableListOf<JSONObject>()
            for (fut in futures) {
                if (isStopped()) break
                try {
                    collected.addAll(fut.get())
                } catch (_: Exception) {
                }
            }
            collected.sortByDescending { it.optDouble("timestamp", 0.0) }
            collected
        } finally {
            pool.shutdownNow()
        }
    }

    fun getFeeds(forceRefresh: Boolean): String {
        if (!forceRefresh) {
            return getCachedFeedsOnly()
        }
        if (refreshFromInternetAndCache()) {
            return getCachedFeedsOnly()
        }
        return getCachedFeedsOnly()
    }

    private fun readAssetText(path: String): String {
        return context.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }
    }

    private fun loadImageDiskCache(): MutableMap<String, String> {
        val map = HashMap<String, String>()
        val f = File(context.filesDir, IMAGE_CACHE_FILE)
        if (f.exists() && f.length() > 2) {
            try {
                val obj = JSONObject(f.readText(Charsets.UTF_8))
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    map[k] = obj.optString(k)
                }
            } catch (_: Exception) {
            }
        }
        return map
    }

    private fun saveImageDiskCache(map: Map<String, String>) {
        try {
            val entries = if (map.size > 2500) map.entries.toList().takeLast(2500) else map.entries.toList()
            val obj = JSONObject()
            for ((k, v) in entries) obj.put(k, v)
            val f = File(context.filesDir, IMAGE_CACHE_FILE)
            val tmp = File(context.filesDir, "$IMAGE_CACHE_FILE.tmp")
            tmp.writeText(obj.toString(), Charsets.UTF_8)
            tmp.renameTo(f)
        } catch (_: Exception) {
        }
    }

    private fun loadPreviousCacheMaps(): Pair<Map<String, Pair<String, String>>, MutableMap<String, String>> {
        val trMap = HashMap<String, Pair<String, String>>()
        val imgMap = loadImageDiskCache()
        // Seed from both bundled feeds.json and local cache so real og:image URLs (e.g. El Yazmaları) are never lost
        val sources = listOfNotNull(
            try { readAssetText("www/data/feeds.json") } catch (_: Exception) { null },
            try {
                val f = File(context.filesDir, CACHE_FILE)
                if (f.exists() && f.length() > 200) f.readText(Charsets.UTF_8) else null
            } catch (_: Exception) { null }
        )
        for (raw in sources) {
            try {
                val items = JSONObject(raw).optJSONArray("items") ?: continue
                for (i in 0 until items.length()) {
                    val it = items.optJSONObject(i) ?: continue
                    val id = it.optString("id")
                    val link = it.optString("link")
                    val img = it.optString("image")
                    val tTr = it.optString("titleTr")
                    val sTr = it.optString("summaryTr")
                    if (id.isNotEmpty() && (tTr.isNotEmpty() || sTr.isNotEmpty())) {
                        trMap[id] = cleanTranslationText(tTr) to cleanTranslationText(sTr)
                    }
                    if (link.startsWith("http") && img.startsWith("http") && !imgMap.containsKey(link)) {
                        imgMap[link] = img
                    }
                }
            } catch (_: Exception) {
            }
        }
        return trMap to imgMap
    }

    private fun httpGetHeadChunk(urlStr: String, timeoutMs: Int, maxBytes: Int = 56 * 1024): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs.coerceAtMost(4500)
            readTimeout = timeoutMs
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", UA)
            setRequestProperty("Accept", "text/html,application/xhtml+xml,*/*;q=0.8")
            setRequestProperty("Accept-Language", "tr-TR,tr;q=0.9,en;q=0.7")
        }
        return try {
            conn.inputStream.use { inp ->
                val buf = ByteArray(maxBytes)
                var total = 0
                while (total < maxBytes) {
                    val n = inp.read(buf, total, maxBytes - total)
                    if (n <= 0) break
                    total += n
                }
                String(buf, 0, total, Charsets.UTF_8)
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun probeOgImage(articleUrl: String): String {
        return try {
            val head = httpGetHeadChunk(articleUrl, 5500)
            val patterns = listOf(
                Regex("<meta[^>]+(?:property|name)=[\"'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE),
                Regex("<meta[^>]+content=[\"']([^\"']+)[\"'][^>]+(?:property|name)=[\"'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)[\"']", RegexOption.IGNORE_CASE),
                Regex("<link[^>]+rel=[\"']image_src[\"'][^>]+href=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
            )
            for (pat in patterns) {
                val m = pat.find(head) ?: continue
                var u = decodeHtmlEntities(m.groupValues[1].trim())
                if (u.startsWith("//")) u = "https:$u"
                else if (u.startsWith("/")) {
                    val parsed = URL(articleUrl)
                    u = "${parsed.protocol}://${parsed.host}$u"
                }
                val low = u.lowercase(Locale.US)
                if (u.startsWith("http") && !low.contains("avatar") && !low.contains("favicon") && !low.contains("emoji") && !low.contains(".svg")) {
                    return upgradeImageUrl(u)
                }
            }
            ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun fetchAllFromInternet(
        prevTranslations: Map<String, Pair<String, String>>,
        imgCache: MutableMap<String, String>
    ): String {
        val config = JSONObject(readAssetText("www/sources.json"))
        val sources = config.getJSONArray("sources")
        val pool = Executors.newFixedThreadPool(16)
        try {
        val futures = mutableListOf<Pair<JSONObject, Future<Pair<List<JSONObject>, JSONObject>>>>()

        for (i in 0 until sources.length()) {
            val src = sources.getJSONObject(i)
            val fut = pool.submit<Pair<List<JSONObject>, JSONObject>> { fetchSource(src) }
            futures.add(src to fut)
        }

        val allItems = mutableListOf<JSONObject>()
        val statusArr = JSONArray()
        for ((src, fut) in futures) {
            try {
                val (items, st) = fut.get()
                allItems.addAll(items)
                statusArr.put(st)
            } catch (e: Exception) {
                statusArr.put(
                    JSONObject()
                        .put("id", src.optString("id"))
                        .put("name", src.optString("name"))
                        .put("tab", src.optString("tab"))
                        .put("ok", false)
                        .put("count", 0)
                        .put("error", e.message ?: "Hata")
                )
            }
        }

        allItems.sortByDescending { it.optDouble("timestamp", 0.0) }

        // Enrich missing real article photos (og:image) with persistent cache — prioritizing TÖP & Alanlar (El Yazmaları, Mor Dayanışma, etc.)
        val needOgImage = mutableListOf<JSONObject>()
        for (it in allItems) {
            if (it.optString("image").isNotBlank()) continue
            val link = it.optString("link")
            if (!link.startsWith("http") || link.contains("news.google.com") || link.contains("resmigazete.gov.tr")) continue
            val cachedImg = imgCache[link]
            if (cachedImg != null) {
                if (cachedImg.startsWith("http")) it.put("image", cachedImg)
            } else {
                needOgImage.add(it)
            }
        }
        needOgImage.sortBy { if (it.optString("tab") == "top") 0 else 1 }
        val toProbe = needOgImage.take(90)
        if (toProbe.isNotEmpty()) {
            val imgFutures = toProbe.map { item ->
                pool.submit {
                    val link = item.optString("link")
                    val found = probeOgImage(link)
                    synchronized(imgCache) {
                        imgCache[link] = found
                    }
                    if (found.isNotBlank()) {
                        item.put("image", found)
                    }
                }
            }
            for (f in imgFutures) {
                try {
                    f.get()
                } catch (_: Exception) {
                }
            }
            saveImageDiskCache(imgCache)
        }

        // Preserve cached Turkish translations & translate top new foreign items in parallel
        val needTranslation = mutableListOf<JSONObject>()
        for (it in allItems) {
            if (it.optString("lang", "tr") != "tr") {
                val prev = prevTranslations[it.optString("id")]
                if (prev != null && prev.first.isNotBlank()) {
                    it.put("titleTr", prev.first)
                    it.put("summaryTr", prev.second)
                } else if (needTranslation.size < 45) {
                    needTranslation.add(it)
                }
            }
        }

        if (needTranslation.isNotEmpty()) {
            val trFutures = needTranslation.map { item ->
                pool.submit {
                    try {
                        val title = item.optString("title")
                        val summary = item.optString("summary")
                        val payload = if (summary.isNotBlank()) "$title ||| $summary" else title
                        val out = translateSingleToTr(payload)
                        if (out.isNotBlank()) {
                            val parts = out.split("|||", limit = 2)
                            item.put("titleTr", cleanTranslationText(parts[0]))
                            if (parts.size > 1) {
                                item.put("summaryTr", cleanTranslationText(parts[1]))
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }
            for (f in trFutures) {
                try {
                    f.get()
                } catch (_: Exception) {
                }
            }
        }

        val itemsArr = JSONArray()
        for (it in allItems) itemsArr.put(it)

        val isoNow = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date())

        return JSONObject()
            .put("generatedAt", isoNow)
            .put("tabs", config.getJSONArray("tabs"))
            .put("topDirectory", config.getJSONArray("topDirectory"))
            .put("sources", sources)
            .put("sourceStatus", statusArr)
            .put("items", itemsArr)
            .toString()
        } finally {
            pool.shutdownNow()
        }
    }

    private fun fetchSource(src: JSONObject): Pair<List<JSONObject>, JSONObject> {
        val urls = mutableListOf(src.optString("url"))
        val fallbacks = src.optJSONArray("fallbackUrls")
        if (fallbacks != null) {
            for (i in 0 until fallbacks.length()) urls.add(fallbacks.optString(i))
        }

        var items = listOf<JSONObject>()
        var err = ""
        for (u in urls) {
            if (u.isNullOrBlank()) continue
            try {
                val xml = httpGetText(u, 6000)
                val parsed = if (u.contains("resmigazete.gov.tr") && xml.take(1000).contains("<html", ignoreCase = true)) {
                    parseResmiGazeteHtml(xml, src)
                } else {
                    parseFeedXml(xml, src, u)
                }
                if (parsed.isNotEmpty()) {
                    items = parsed
                    err = ""
                    break
                }
            } catch (e: Exception) {
                err = e.message ?: "Bağlantı hatası"
            }
        }

        val ytId = src.optString("youtubeChannelId")
        if (ytId.isNotBlank()) {
            val ytUrl = "https://www.youtube.com/feeds/videos.xml?channel_id=$ytId"
            if (ytUrl != src.optString("url")) {
                try {
                    val ytXml = httpGetText(ytUrl, 5500)
                    val ytItems = parseFeedXml(ytXml, src, ytUrl)
                    items = (items + ytItems).distinctBy { it.optString("link") }
                } catch (_: Exception) {
                }
            }
        }

        val status = JSONObject()
            .put("id", src.optString("id"))
            .put("name", src.optString("name"))
            .put("tab", src.optString("tab"))
            .put("ok", items.isNotEmpty())
            .put("count", items.size)
            .put("error", if (items.isNotEmpty()) "" else err)

        return items to status
    }

    private fun httpGetText(urlStr: String, timeoutMs: Int): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs.coerceAtMost(5000)
            readTimeout = timeoutMs
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", UA)
            setRequestProperty("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, */*")
            setRequestProperty("Accept-Language", "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7")
        }
        return try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun parseResmiGazeteHtml(htmlText: String, src: JSONObject): List<JSONObject> {
        val items = mutableListOf<JSONObject>()
        val seen = HashSet<String>()
        val nowMs = System.currentTimeMillis()
        val isoNow = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(nowMs))
        val baseTs = nowMs / 1000.0
        val rx = Regex("<a[^>]+href=[\"']([^\"']*eskiler/[^\"']+)[\"'][^>]*>(.*?)</a>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
        var idx = 0
        for (m in rx.findAll(htmlText)) {
            var href = decodeHtmlEntities(m.groupValues[1].trim())
            href = when {
                href.startsWith("http") -> href
                href.startsWith("/") -> "https://www.resmigazete.gov.tr$href"
                else -> "https://www.resmigazete.gov.tr/$href"
            }
            if (!seen.add(href)) continue
            val title = stripHtml(m.groupValues[2]).trimStart('–', '—', '-', ' ').trim()
            if (title.length < 12 || title.startsWith("PDF Görüntüle", ignoreCase = true)) continue
            val id = sha1("${src.optString("id")}:$href").take(14)
            items.add(
                JSONObject()
                    .put("id", id)
                    .put("title", title)
                    .put("link", href)
                    .put("summary", "T.C. Resmî Gazete günlük sayı içeriği — kararın tam metnini görmek için açabilirsiniz.")
                    .put("content", "")
                    .put("image", "")
                    .put("publishedAt", isoNow)
                    .put("timestamp", baseTs - idx)
                    .put("author", "T.C. Resmî Gazete")
                    .put("categories", JSONArray().put("Mevzuat"))
                    .put("sourceId", src.optString("id"))
                    .put("sourceName", src.optString("shortName").ifBlank { src.optString("name") })
                    .put("sourceFullName", src.optString("name"))
                    .put("sourceTag", src.optString("tag"))
                    .put("tab", src.optString("tab"))
                    .put("lang", "tr")
            )
            idx++
            if (items.size >= MAX_ITEMS_PER_SOURCE) break
        }
        return items
    }

    private fun parseFeedXml(xmlRaw: String, src: JSONObject, feedUrl: String): List<JSONObject> {
        val cleaned = xmlRaw.substringAfter("<", "").let { if (it.isEmpty()) xmlRaw else "<$it" }
            .replace(Regex("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]"), "")
            .replace(Regex("&(?!(?:amp|lt|gt|quot|apos|#\\d+|#x[0-9a-fA-F]+);)"), "&amp;")

        val factory = XmlPullParserFactory.newInstance().apply { isNamespaceAware = false }
        val parser = factory.newPullParser()
        parser.setInput(StringReader(cleaned))

        val items = mutableListOf<JSONObject>()
        var inItem = false
        var tag = ""
        var title = ""
        var link = ""
        var desc = ""
        var content = ""
        var pubDate = ""
        var author = ""
        var image = ""
        val isGnews = feedUrl.contains("news.google.com/rss")

        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT && items.size < MAX_ITEMS_PER_SOURCE) {
            when (event) {
                XmlPullParser.START_TAG -> {
                    val name = parser.name.lowercase(Locale.US)
                    if (name == "item" || name == "entry") {
                        inItem = true
                        title = ""; link = ""; desc = ""; content = ""; pubDate = ""; author = ""; image = ""
                    } else if (inItem) {
                        tag = name
                        if (name == "link") {
                            val href = parser.getAttributeValue(null, "href")
                            if (!href.isNullOrBlank() && link.isBlank()) link = href.trim()
                        } else if (name.endsWith("content") || name.endsWith("thumbnail") || name == "enclosure") {
                            val u = parser.getAttributeValue(null, "url")
                            val t = (parser.getAttributeValue(null, "type") ?: "").lowercase(Locale.US)
                            if (!u.isNullOrBlank() && (name.endsWith("thumbnail") || t.contains("image") || u.contains(".jpg", true) || u.contains(".png", true) || u.contains(".webp", true))) {
                                if (image.isBlank()) image = decodeHtmlEntities(u.trim())
                            }
                        }
                    }
                }
                XmlPullParser.TEXT -> {
                    if (inItem && tag.isNotEmpty()) {
                        val txt = parser.text ?: ""
                        when (tag) {
                            "title" -> title += txt
                            "link" -> if (link.isBlank()) link += txt
                            "description", "summary" -> desc += txt
                            "content:encoded", "content" -> content += txt
                            "pubdate", "published", "updated", "dc:date" -> pubDate += txt
                            "dc:creator", "author", "source" -> author += txt
                        }
                    }
                }
                XmlPullParser.END_TAG -> {
                    val name = parser.name.lowercase(Locale.US)
                    if (name == "item" || name == "entry") {
                        inItem = false
                        val cleanTitle = stripHtml(title)
                        val cleanLink = link.trim()
                        if (cleanTitle.isNotBlank() && cleanLink.startsWith("http")) {
                            val rawBest = if (content.length > desc.length) content else desc
                            if (image.isBlank()) image = extractHtmlImg(rawBest)
                            if (image.isBlank()) image = youtubeThumb(cleanLink)
                            image = upgradeImageUrl(image)

                            var cleanSummary = stripHtml(if (desc.isNotBlank()) desc else content)
                            if (isGnews && author.isNotBlank()) {
                                val srcClean = stripHtml(author)
                                if (cleanSummary.length < 30 || cleanSummary.startsWith(cleanTitle.take(20), true)) {
                                    cleanSummary = "$srcClean üzerinden basın yansıması."
                                }
                            }
                            if (cleanSummary.length > 280) {
                                cleanSummary = cleanSummary.take(280).substringBeforeLast(" ") + "…"
                            }

                            val (isoDate, tsSec) = parseDate(pubDate.trim())
                            val id = sha1("${src.optString("id")}:$cleanLink").take(14)

                            items.add(
                                JSONObject()
                                    .put("id", id)
                                    .put("title", cleanTitle)
                                    .put("link", cleanLink)
                                    .put("summary", cleanSummary)
                                    .put("content", "")
                                    .put("image", image)
                                    .put("publishedAt", isoDate)
                                    .put("timestamp", tsSec)
                                    .put("author", stripHtml(author).take(80))
                                    .put("categories", JSONArray())
                                    .put("sourceId", src.optString("id"))
                                    .put("sourceName", src.optString("shortName").ifBlank { src.optString("name") })
                                    .put("sourceFullName", src.optString("name"))
                                    .put("sourceTag", src.optString("tag"))
                                    .put("tab", src.optString("tab"))
                                    .put("lang", src.optString("lang", "tr"))
                            )
                        }
                    }
                    tag = ""
                }
            }
            event = parser.next()
        }
        return items
    }

    private fun translateSingleToTr(txt: String): String {
        val clean = decodeHtmlEntities(txt).trim()
        if (clean.isBlank()) return ""
        val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=tr&dt=t&q=" +
            URLEncoder.encode(clean.take(1600), "UTF-8")
        val raw = httpGetText(url, 8000)
        val arr = JSONArray(raw).getJSONArray(0)
        val sb = StringBuilder()
        for (i in 0 until arr.length()) {
            sb.append(arr.getJSONArray(i).optString(0))
        }
        return cleanTranslationText(sb.toString())
    }

    fun translateTextsToTr(texts: List<String>): List<String> {
        return texts.map { txt ->
            if (txt.isBlank()) ""
            else try {
                translateSingleToTr(txt)
            } catch (_: Exception) {
                decodeHtmlEntities(txt)
            }
        }
    }

    private fun collectParagraphsFromHtml(chunk: String): List<String> {
        val out = mutableListOf<String>()
        var last = ""
        // Supports standard </p> AND HTML5 omitted </p> closing tags (e.g. BirGün)
        val pRegex = Regex(
            "<(?:p|h2|h3|blockquote)\\b[^>]*>(.*?)(?=</(?:p|h2|h3|blockquote)>|<p\\b|<div\\b|<section\\b|<nav\\b|<aside\\b|<footer\\b|<header\\b|<figure\\b|</div>|</article>|</main>|</section>|$)",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
        )
        for (m in pRegex.findAll(chunk)) {
            val t = stripHtml(m.groupValues[1])
            if (t.length >= 36 && t != last && !BOILERPLATE_RE.containsMatchIn(t)) {
                out.add(t)
                last = t
                if (out.size >= 45) break
            }
        }
        return out
    }

    fun extractArticleJson(articleUrl: String): String {
        return try {
            val html = httpGetText(articleUrl, 10000)
            val cleaned = html
                .replace(Regex("<(script|style|noscript|nav|footer|header|aside|form|svg|iframe|button)[^>]*>.*?</\\1>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)), " ")

            // Prefer itemprop=articleBody or <article> or <main>, falling back to full cleaned HTML
            val articleMatches = Regex("<article\\b[^>]*>(.*?)</article>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
                .findAll(cleaned)
                .map { it.groupValues[1] }
                .toList()
            val longestArticle = articleMatches.maxByOrNull { it.length }
            val mainChunk = Regex("<main\\b[^>]*>(.*?)</main>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
                .find(cleaned)?.groupValues?.getOrNull(1)

            var found = if (longestArticle != null) collectParagraphsFromHtml(longestArticle) else emptyList()
            if (found.size < 2 && mainChunk != null) {
                found = collectParagraphsFromHtml(mainChunk)
            }
            if (found.size < 2) {
                found = collectParagraphsFromHtml(cleaned)
            }

            val paras = JSONArray()
            for (p in found) paras.put(p)

            JSONObject()
                .put("ok", paras.length() > 0)
                .put("paragraphs", paras)
                .toString()
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: "Hata").toString()
        }
    }

    private fun upgradeImageUrl(url: String): String {
        if (url.isBlank()) return ""
        var u = url.trim()
        u = u.replace(Regex("/rcman/Cw\\d{2,3}h\\d{2,3}[^/]*/"), "/rcman/Cw1280h720q95gc/")
        u = u.replace(Regex("/2/(?:150|200|240|300|320)/(?:84|112|135|169|180)/"), "/2/1280/720/")
        if (u.contains("ichef.bbci.co.uk/")) {
            u = u.replace(Regex("/(?:240|320|480)/"), "/976/")
        }
        if (u.contains("democracynow.org/images/")) {
            u = u.replace(Regex("/w(?:160|240|320|480)/"), "/full_hd/")
        }
        if (u.contains("i.guim.co.uk/")) {
            u = u.replace(Regex("width=\\d+"), "width=1200")
        }
        if (u.contains("ytimg.com/vi/")) {
            u = u.replace(Regex("/(?:hqdefault|mqdefault|default)\\.jpg"), "/maxresdefault.jpg")
        }
        return u
    }

    private fun youtubeThumb(link: String): String {
        val vid = when {
            link.contains("watch?v=") -> link.substringAfter("watch?v=").substringBefore("&")
            link.contains("/shorts/") -> link.substringAfter("/shorts/").substringBefore("?").substringBefore("/")
            else -> ""
        }
        return if (vid.isNotBlank()) "https://i.ytimg.com/vi/$vid/maxresdefault.jpg" else ""
    }

    private fun extractHtmlImg(html: String): String {
        val m = Regex("<img[^>]+(?:src|data-src)=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE).find(html)
        val u = decodeHtmlEntities(m?.groupValues?.getOrNull(1)?.trim() ?: "")
        return if (u.startsWith("http")) u else ""
    }

    /** Deep HTML entity decoder (handles &#x27;, &#xC7;, &#8217;, &rsquo;, &nbsp;, double-encoded &amp;#x27;, etc.). */
    private fun decodeHtmlEntities(input: String): String {
        if (input.isEmpty() || !input.contains('&')) {
            return input.replace('\u00A0', ' ').replace("\u200B", "")
        }
        var s = input
        repeat(3) {
            val prev = s
            // Decode hex entities (e.g. &#x27; -> ', &#xC7; -> Ç, &#x11F; -> ğ)
            s = Regex("&#[xX]([0-9a-fA-F]{1,6});").replace(s) { m ->
                val cp = m.groupValues[1].toIntOrNull(16)
                if (cp != null && cp > 0) String(Character.toChars(cp)) else m.value
            }
            // Decode decimal entities (e.g. &#39; -> ', &#8217; -> ’)
            s = Regex("&#(\\d{1,7});").replace(s) { m ->
                val cp = m.groupValues[1].toIntOrNull(10)
                if (cp != null && cp > 0) String(Character.toChars(cp)) else m.value
            }
            // Decode common named entities
            s = s
                .replace("&nbsp;", " ")
                .replace("&rsquo;", "’")
                .replace("&lsquo;", "‘")
                .replace("&rdquo;", "”")
                .replace("&ldquo;", "“")
                .replace("&ndash;", "–")
                .replace("&mdash;", "—")
                .replace("&hellip;", "…")
                .replace("&apos;", "'")
                .replace("&quot;", "\"")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&amp;", "&")
            if (s.contains('&')) {
                try {
                    val decoded = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        Html.fromHtml(s.replace("<", "&lt;"), Html.FROM_HTML_MODE_LEGACY).toString()
                    } else {
                        @Suppress("DEPRECATION")
                        Html.fromHtml(s.replace("<", "&lt;")).toString()
                    }
                    s = decoded
                } catch (_: Exception) {
                }
            }
            if (s == prev) return@repeat
        }
        return s.replace('\u00A0', ' ').replace("\u200B", "")
    }

    private fun cleanTranslationText(text: String): String {
        if (text.isBlank()) return ""
        var s = decodeHtmlEntities(text)
        s = s.replace(Regex("\\s+([,.;:!?])"), "$1")
        s = s.replace(
            Regex("([A-Za-zÇĞİÖŞÜçğıöşü])\\s*['’]\\s*(nın|nin|nun|nün|ın|in|un|ün|da|de|ta|te|dan|den|tan|ten|ya|ye|yı|yi|yu|yü|a|e|ı|i|u|ü|la|le)\\b"),
            "$1'$2"
        )
        s = s.replace(Regex("[ \\t]+"), " ")
        return s.trim()
    }

    private fun stripHtml(raw: String): String {
        val noTags = raw.replace(Regex("<[^>]+>"), " ")
        return decodeHtmlEntities(noTags)
            .replace(Regex("The post\\b.*?appeared first on\\b.*", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun parseDate(raw: String): Pair<String, Double> {
        if (raw.isBlank()) return "" to 0.0
        for (fmt in RFC822_FORMATS) {
            try {
                val sdf = SimpleDateFormat(fmt, Locale.US).apply { isLenient = true }
                val dt = sdf.parse(raw) ?: continue
                val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }.format(dt)
                return iso to (dt.time / 1000.0)
            } catch (_: Exception) {
            }
        }
        return "" to 0.0
    }

    private fun sha1(input: String): String {
        val md = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
        return md.joinToString("") { "%02x".format(it) }
    }
}
