package com.kupur.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Runs periodically (~every 15 min) via Android JobScheduler even when KÜPÜR is completely closed.
 * 1) Refreshes feeds in the background and fires topic notifications for newly arrived matches.
 * 2) Checks GitHub Releases for newer KÜPÜR versions and notifies the user with a one-tap download link.
 */
class KupurSyncJobService : JobService() {

    companion object {
        const val JOB_ID = 4701
        const val NOTIF_CHANNEL_ALERTS = "kupur_topic_alerts"
        const val NOTIF_CHANNEL_UPDATES = "kupur_app_updates"
        const val GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/Efe-Ulas/kupur/releases/latest"

        private val STRICT_ACRONYMS = setOf(
            "abd", "ab", "bm", "nato", "töp", "hes", "kyk", "sgk", "ttb", "tmmob",
            "tbmm", "aym", "aihm", "mhrs", "isig", "rtük", "disk", "kesk", "u.s.",
            "eu", "war", "g20", "brics", "çedes", "lgbt", "lgbti"
        )

        fun schedulePeriodicSync(context: Context) {
            try {
                val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
                val existing = js.allPendingJobs.any { it.id == JOB_ID }
                if (existing) return
                val comp = ComponentName(context, KupurSyncJobService::class.java)
                val info = JobInfo.Builder(JOB_ID, comp)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15L * 60L * 1000L)
                    .setPersisted(true)
                    .build()
                js.schedule(info)
            } catch (_: Exception) {
            }
        }

        fun compareSemver(a: String, b: String): Int {
            val pa = a.trim().removePrefix("v").split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
            val pb = b.trim().removePrefix("v").split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
            val maxLen = maxOf(pa.size, pb.size)
            for (i in 0 until maxLen) {
                val va = pa.getOrElse(i) { 0 }
                val vb = pb.getOrElse(i) { 0 }
                if (va != vb) return va.compareTo(vb)
            }
            return 0
        }

        fun checkLatestGithubRelease(currentVersion: String): JSONObject {
            val out = JSONObject()
                .put("ok", false)
                .put("currentVersion", currentVersion)
                .put("hasUpdate", false)
            return try {
                val conn = (URL(GITHUB_LATEST_RELEASE_API).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "KupurAndroid/$currentVersion")
                }
                if (conn.responseCode != 200) {
                    conn.disconnect()
                    return out
                }
                val raw = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                conn.disconnect()
                val rel = JSONObject(raw)
                val tag = rel.optString("tag_name").trim()
                val cleanLatest = tag.removePrefix("v")
                val htmlUrl = rel.optString("html_url", "https://github.com/Efe-Ulas/kupur/releases/latest")
                var apkUrl = ""
                val assets = rel.optJSONArray("assets")
                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val a = assets.optJSONObject(i) ?: continue
                        if (a.optString("name").endsWith(".apk", ignoreCase = true)) {
                            apkUrl = a.optString("browser_download_url")
                            break
                        }
                    }
                }
                val hasUpdate = cleanLatest.isNotBlank() && compareSemver(cleanLatest, currentVersion) > 0
                out
                    .put("ok", true)
                    .put("latestVersion", cleanLatest)
                    .put("tagName", tag)
                    .put("releaseTitle", rel.optString("name", "KÜPÜR $tag"))
                    .put("releaseUrl", htmlUrl)
                    .put("apkUrl", apkUrl.ifBlank { htmlUrl })
                    .put("hasUpdate", hasUpdate)
            } catch (e: Exception) {
                out.put("error", e.message ?: "Hata")
            }
        }
    }

    private val worker = Executors.newSingleThreadExecutor()

    override fun onStartJob(params: JobParameters?): Boolean {
        worker.execute {
            try {
                runBackgroundSync()
            } catch (_: Exception) {
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        return true
    }

    private fun runBackgroundSync() {
        ensureChannels()
        val prefs = getSharedPreferences("kupur_alerts", Context.MODE_PRIVATE)
        val engine = FeedEngine(applicationContext)

        // 1. Capture previously seen item IDs before refresh
        val seenIds = HashSet<String>()
        val savedSeen = prefs.getString("seen_ids_json", "")
        if (!savedSeen.isNullOrBlank()) {
            try {
                val arr = JSONArray(savedSeen)
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i)
                    if (s.isNotBlank()) seenIds.add(s)
                }
            } catch (_: Exception) {
            }
        }
        if (seenIds.isEmpty()) {
            try {
                val curItems = JSONObject(engine.getCachedFeedsOnly()).optJSONArray("items")
                if (curItems != null) {
                    for (i in 0 until curItems.length()) {
                        val id = curItems.optJSONObject(i)?.optString("id") ?: ""
                        if (id.isNotBlank()) seenIds.add(id)
                    }
                }
            } catch (_: Exception) {
            }
        }

        // 2. Refresh feeds from internet in background
        val ok = engine.refreshFromInternetAndCache()
        if (ok) {
            val prefsJson = prefs.getString("prefs_json", "")
            val alertsCfg = try {
                if (!prefsJson.isNullOrBlank()) JSONObject(prefsJson) else null
            } catch (_: Exception) {
                null
            }
            val alertsEnabled = alertsCfg?.optBoolean("enabled", false) ?: false

            val freshItems = try {
                JSONObject(engine.getCachedFeedsOnly()).optJSONArray("items")
            } catch (_: Exception) {
                null
            }

            if (freshItems != null) {
                val matched = mutableListOf<Pair<String, JSONObject>>()
                for (i in 0 until freshItems.length()) {
                    val it = freshItems.optJSONObject(i) ?: continue
                    val id = it.optString("id")
                    if (id.isBlank() || seenIds.contains(id)) continue
                    seenIds.add(id)
                    if (alertsEnabled && alertsCfg != null) {
                        val hit = matchArticleTopic(it, alertsCfg)
                        if (hit.isNotBlank()) {
                            matched.add(hit to it)
                        }
                    }
                }
                // Persist updated seen IDs (keep last 2500)
                val trimmed = seenIds.toList().takeLast(2500)
                val newSeenArr = JSONArray()
                for (s in trimmed) newSeenArr.put(s)
                prefs.edit().putString("seen_ids_json", newSeenArr.toString()).apply()

                if (matched.isNotEmpty() && canPostNotifications()) {
                    if (matched.size <= 2) {
                        for ((topicLabel, art) in matched) {
                            val title = art.optString("titleTr").ifBlank { art.optString("title") }
                            postArticleNotification(
                                "$topicLabel · ${art.optString("sourceName", "KÜPÜR")}",
                                title,
                                art.optString("id")
                            )
                        }
                    } else {
                        val (topicLabel, art) = matched[0]
                        val title = art.optString("titleTr").ifBlank { art.optString("title") }
                        postArticleNotification(
                            "KÜPÜR · ${matched.size} yeni konu haberi",
                            "$topicLabel: $title (+${matched.size - 1} haber daha)",
                            art.optString("id")
                        )
                    }
                }
            }
        }

        // 3. Check GitHub Releases for a newer version at most once every 2 hours
        val lastCheckMs = prefs.getLong("last_update_check_ms", 0L)
        if (System.currentTimeMillis() - lastCheckMs > 2L * 60L * 60L * 1000L) {
            prefs.edit().putLong("last_update_check_ms", System.currentTimeMillis()).apply()
            val curVer = try {
                packageManager.getPackageInfo(packageName, 0).versionName ?: "1.8.0"
            } catch (_: Exception) {
                "1.8.0"
            }
            val rel = checkLatestGithubRelease(curVer)
            if (rel.optBoolean("hasUpdate", false)) {
                val tag = rel.optString("tagName")
                val notifiedTag = prefs.getString("notified_update_tag", "")
                if (tag.isNotBlank() && tag != notifiedTag && canPostNotifications()) {
                    prefs.edit().putString("notified_update_tag", tag).apply()
                    val dlUrl = rel.optString("apkUrl", rel.optString("releaseUrl"))
                    postUpdateNotification(tag, dlUrl)
                }
            }
        }
    }

    private fun kwMatches(hayLower: String, kwRaw: String): Boolean {
        val kw = kwRaw.trim().lowercase(Locale("tr", "TR"))
        if (kw.isBlank()) return false
        val escaped = Regex.escape(kw)
        val left = "(?:^|[^a-zçğıöşü0-9])"
        val right = if (STRICT_ACRONYMS.contains(kw)) "(?=$|[^a-zçğıöşü0-9])" else ""
        return Regex("$left$escaped$right", RegexOption.IGNORE_CASE).containsMatchIn(hayLower)
    }

    private fun matchArticleTopic(item: JSONObject, cfg: JSONObject): String {
        val hay = listOf(
            item.optString("title"),
            item.optString("titleTr"),
            item.optString("summary"),
            item.optString("summaryTr"),
            item.optString("sourceName")
        ).joinToString(" ").lowercase(Locale("tr", "TR"))

        val topics = cfg.optJSONArray("topics")
        if (topics != null) {
            for (i in 0 until topics.length()) {
                val t = topics.optJSONObject(i) ?: continue
                val tid = t.optString("id")
                val lbl = t.optString("label")
                if (tid == "top-alanlar" && item.optString("tab") == "top") return lbl
                val kws = t.optJSONArray("keywords") ?: continue
                for (j in 0 until kws.length()) {
                    if (kwMatches(hay, kws.optString(j))) return lbl
                }
            }
        }
        val custom = cfg.optJSONArray("customKeywords")
        if (custom != null) {
            for (i in 0 until custom.length()) {
                val ck = custom.optString(i).trim()
                if (ck.length >= 2 && kwMatches(hay, ck)) return "#$ck"
            }
        }
        return ""
    }

    private fun canPostNotifications(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        }
        return true
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(NOTIF_CHANNEL_ALERTS, "Konu Bildirimleri", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Seçtiğiniz konularda yeni haber geldiğinde bildirim verir."
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(NOTIF_CHANNEL_UPDATES, "Uygulama Güncellemeleri", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Yeni KÜPÜR sürümü yayınlandığında haber verir."
                }
            )
        }
    }

    private fun postArticleNotification(title: String, body: String, articleId: String) {
        try {
            val tapIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (articleId.isNotBlank()) putExtra("article_id", articleId)
            }
            val notifId = if (articleId.isNotBlank()) (articleId.hashCode() and 0x7FFFFFFF) else (System.currentTimeMillis() % 100000).toInt()
            val pi = PendingIntent.getActivity(this, notifId, tapIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val builder = NotificationCompat.Builder(this, NOTIF_CHANNEL_ALERTS)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title.take(100))
                .setContentText(body.take(180))
                .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(360)))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(pi)
            NotificationManagerCompat.from(this).notify(notifId, builder.build())
        } catch (_: Exception) {
        }
    }

    private fun postUpdateNotification(tag: String, downloadUrl: String) {
        try {
            val tapIntent = Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            val pi = PendingIntent.getActivity(this, 99881, tapIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val builder = NotificationCompat.Builder(this, NOTIF_CHANNEL_UPDATES)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("KÜPÜR Yeni Sürüm Hazır ($tag)")
                .setContentText("Yeni sürüm yayınlandı. Güncellemek için dokunun.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
            NotificationManagerCompat.from(this).notify(99881, builder.build())
        } catch (_: Exception) {
        }
    }
}
