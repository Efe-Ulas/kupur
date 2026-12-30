package com.kupur.app

import android.content.Context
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
 * Fetches live news directly over mobile data or Wi-Fi with zero server requirement.
 */
class FeedEngine(private val context: Context) {

    companion object {
        private const val UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 KupurApp/1.0"
        private const val CACHE_FILE = "feeds_cache.json"
        private const val MAX_ITEMS_PER_SOURCE = 20
        private val RFC822_FORMATS = listOf(
            "EEE, dd MMM yyyy HH:mm:ss Z",
            "EEE, dd MMM yyyy HH:mm:ss zzz",
            "dd MMM yyyy HH:mm:ss Z",
            "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd HH:mm:ss"
        )
    }

    fun getFeeds(forceRefresh: Boolean): String {
        val cache = File(context.filesDir, CACHE_FILE)
        val isFresh = cache.exists() && (System.currentTimeMillis() - cache.lastModified() < 10 * 60 * 1000L)
        if (!forceRefresh && isFresh) {
            return cache.readText(Charsets.UTF_8)
        }
        return try {
            val fresh = fetchAllFromInternet()
            cache.writeText(fresh, Charsets.UTF_8)
            fresh
        } catch (_: Exception) {
            if (cache.exists()) cache.readText(Charsets.UTF_8)
            else readAssetText("www/data/feeds.json")
        }
    }

    private fun readAssetText(path: String): String {
        return context.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }
    }

    private fun fetchAllFromInternet(): String {
        val config = JSONObject(readAssetText("www/sources.json"))
        val sources = config.getJSONArray("sources")
        val pool = Executors.newFixedThreadPool(10)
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
        pool.shutdown()

        allItems.sortByDescending { it.optDouble("timestamp", 0.0) }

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
                val xml = httpGetText(u, 10000)
                val parsed = parseFeedXml(xml, src, u)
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
                    val ytXml = httpGetText(ytUrl, 8000)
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
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", UA)
            setRequestProperty("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, */*")
        }
        return try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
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
                                if (image.isBlank()) image = u.trim()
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

    fun translateTextsToTr(texts: List<String>): List<String> {
        return texts.map { txt ->
            if (txt.isBlank()) ""
            else try {
                val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=tr&dt=t&q=" +
                    URLEncoder.encode(txt.take(1600), "UTF-8")
                val raw = httpGetText(url, 8000)
                val arr = JSONArray(raw).getJSONArray(0)
                val sb = StringBuilder()
                for (i in 0 until arr.length()) {
                    sb.append(arr.getJSONArray(i).optString(0))
                }
                sb.toString().trim()
            } catch (_: Exception) {
                txt
            }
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
        val u = m?.groupValues?.getOrNull(1)?.trim() ?: ""
        return if (u.startsWith("http")) u else ""
    }

    private fun stripHtml(raw: String): String {
        return raw
            .replace(Regex("<[^>]+>"), " ")
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&nbsp;", " ")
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
