package com.kupur.app

import android.app.job.JobParameters
import android.app.job.JobService
import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Legacy JobService kept for seamless migration from v1.8.0 (immediately hands off to WorkManager
 * and cancels the old heavy JobScheduler task) + GitHub Release update checker utilities.
 */
class KupurSyncJobService : JobService() {

    companion object {
        const val JOB_ID = 4701
        const val NOTIF_CHANNEL_ALERTS = NotificationHelper.CHANNEL_ALERTS
        const val NOTIF_CHANNEL_UPDATES = NotificationHelper.CHANNEL_UPDATES
        const val GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/Efe-Ulas/kupur/releases/latest"

        fun schedulePeriodicSync(context: Context) {
            KupurSyncWorker.schedulePeriodicSync(context.applicationContext)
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

    override fun onStartJob(params: JobParameters?): Boolean {
        KupurSyncWorker.schedulePeriodicSync(applicationContext)
        jobFinished(params, false)
        return false
    }

    override fun onStopJob(params: JobParameters?): Boolean = false
}
