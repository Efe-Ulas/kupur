package com.kupur.app

import android.app.job.JobScheduler
import android.content.Context
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.firebase.FirebaseApp
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Reliable AndroidX WorkManager background worker (fallback & companion to FCM).
 * Uses lightweight RSS-only scanning (~3-5s, no og:image or translation calls) so it completes
 * well within Android background execution quotas without draining battery.
 */
class KupurSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    companion object {
        private const val TAG = "KupurSyncWorker"
        const val UNIQUE_PERIODIC_NAME = "kupur_periodic_rss_alerts_v2"
        private const val UNIQUE_TEST_NAME = "kupur_delayed_bg_test"

        private val STRICT_ACRONYMS = setOf(
            "abd", "ab", "bm", "nato", "töp", "hes", "kyk", "sgk", "ttb", "tmmob",
            "tbmm", "aym", "aihm", "mhrs", "isig", "rtük", "disk", "kesk", "u.s.",
            "eu", "war", "g20", "brics", "çedes", "lgbt", "lgbti"
        )

        fun schedulePeriodicSync(context: Context) {
            try {
                // Cancel legacy heavy JobScheduler job so only WorkManager runs
                val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
                js?.cancel(KupurSyncJobService.JOB_ID)

                val constraints = Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()

                val request = PeriodicWorkRequestBuilder<KupurSyncWorker>(15, TimeUnit.MINUTES)
                    .setConstraints(constraints)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES)
                    .build()

                WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
                    UNIQUE_PERIODIC_NAME,
                    ExistingPeriodicWorkPolicy.KEEP,
                    request
                )
                context.getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean("work_manager_scheduled", true)
                    .apply()
                // Also arm Doze-piercing AlarmManager chain when FCM is not yet active
                KupurAlarmReceiver.scheduleNextAlarm(context.applicationContext, 15L)
            } catch (e: Exception) {
                Log.e(TAG, "schedulePeriodicSync failed", e)
            }
        }

        fun scheduleDelayedTest(context: Context, delaySec: Int = 5) {
            val safeDelay = delaySec.coerceIn(1, 30).toLong()
            val req = OneTimeWorkRequestBuilder<KupurSyncWorker>()
                .setInitialDelay(safeDelay, TimeUnit.SECONDS)
                .setInputData(workDataOf("test_only" to true))
                .build()
            WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
                UNIQUE_TEST_NAME,
                ExistingWorkPolicy.REPLACE,
                req
            )
        }
    }

    override fun getForegroundInfo(): ForegroundInfo {
        NotificationHelper.ensureChannels(applicationContext)
        val notif = NotificationCompat.Builder(applicationContext, NotificationHelper.CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_kupur)
            .setContentTitle("KÜPÜR")
            .setContentText("Yeni haberler kontrol ediliyor...")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
        return ForegroundInfo(4708, notif)
    }

    override fun doWork(): Result {
        NotificationHelper.ensureChannels(applicationContext)
        val prefs = applicationContext.getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)

        if (inputData.getBoolean("test_only", false)) {
            val ok = NotificationHelper.postArticleNotification(
                context = applicationContext,
                title = "KÜPÜR · Arka Plan WorkManager Testi",
                body = "Arka plan servisi başarıyla çalıştı! Uygulama kapalıyken de konu bildirimleriniz bu kanaldan iletilecek.",
                articleId = "",
                topicLabel = "Arka Plan Testi",
                sourceName = "KÜPÜR",
                recordInInbox = true
            )
            recordSyncDiag(prefs, if (ok) "test_ok" else "test_no_perm", "")
            return Result.success()
        }

        return try {
            val prefsJson = prefs.getString("prefs_json", "") ?: ""
            val alertsCfg = try {
                if (prefsJson.isNotBlank()) JSONObject(prefsJson) else null
            } catch (_: Exception) {
                null
            }
            val alertsEnabled = alertsCfg?.optBoolean("enabled", false) ?: false

            // Skip redundant 87-source local polling when FCM server push is confirmed active & synced
            val fcmReady = try { FirebaseApp.getApps(applicationContext).isNotEmpty() } catch (_: Exception) { false }
            val fcmSynced = fcmReady && prefs.getBoolean("fcm_synced_ok", false) && !prefs.getString("fcm_token", "").isNullOrBlank()

            if (alertsCfg != null && alertsEnabled && fcmSynced) {
                recordSyncDiag(prefs, "fcm_aktif", "")
                checkUpdatesThrottled(prefs)
                return Result.success()
            }

            val disabledSources = HashSet<String>()
            val dsArr = alertsCfg?.optJSONArray("disabledSources")
            if (dsArr != null) {
                for (i in 0 until dsArr.length()) {
                    val s = dsArr.optString(i)
                    if (s.isNotBlank()) disabledSources.add(s)
                }
            }

            if (alertsCfg != null && alertsEnabled) {
                val engine = FeedEngine(applicationContext)
                val seenIds = loadSeenIds(prefs, engine)
                val freshItems = engine.fetchRssOnlyForAlerts(disabledSources) { isStopped }

                if (isStopped) {
                    recordSyncDiag(prefs, "stopped", "İş sistem tarafından durduruldu")
                    return Result.retry()
                }

                val matched = mutableListOf<Pair<String, JSONObject>>()
                val unmatchedNewIds = mutableListOf<String>()

                for (it in freshItems) {
                    val id = it.optString("id")
                    if (id.isBlank() || seenIds.contains(id)) continue
                    val hit = matchArticleTopic(it, alertsCfg)
                    if (hit.isNotBlank()) {
                        matched.add(hit to it)
                    } else {
                        unmatchedNewIds.add(id)
                    }
                }

                // Mark unmatched items seen immediately
                seenIds.addAll(unmatchedNewIds)

                if (matched.isNotEmpty()) {
                    val canNotify = NotificationHelper.canPostNotifications(applicationContext)
                    if (canNotify) {
                        var anyDelivered = false
                        if (matched.size <= 2) {
                            for ((topicLabel, art) in matched) {
                                val title = art.optString("titleTr").ifBlank { art.optString("title") }
                                if (NotificationHelper.postArticleNotification(
                                        applicationContext,
                                        "$topicLabel · ${art.optString("sourceName", "KÜPÜR")}",
                                        title,
                                        art.optString("id"),
                                        topicLabel,
                                        art.optString("sourceName", "KÜPÜR"),
                                        true,
                                        art.optString("link")
                                    )
                                ) {
                                    anyDelivered = true
                                }
                            }
                        } else {
                            val (topicLabel, art) = matched[0]
                            val title = art.optString("titleTr").ifBlank { art.optString("title") }
                            anyDelivered = NotificationHelper.postArticleNotification(
                                applicationContext,
                                "KÜPÜR · ${matched.size} yeni konu haberi",
                                "$topicLabel: $title (+${matched.size - 1} haber daha)",
                                art.optString("id"),
                                topicLabel,
                                art.optString("sourceName", "KÜPÜR"),
                                true,
                                art.optString("link")
                            )
                        }
                        // Only mark matched items as seen if notification actually succeeded!
                        if (anyDelivered) {
                            for ((_, art) in matched) {
                                val id = art.optString("id")
                                if (id.isNotBlank()) seenIds.add(id)
                            }
                        }
                    } else {
                        Log.w(TAG, "Matched ${matched.size} items but notification permission is missing; keeping unseen.")
                    }
                }

                saveSeenIds(prefs, seenIds)
                recordSyncDiag(prefs, "ok (${matched.size} yeni)", "")
            } else {
                recordSyncDiag(prefs, "bildirim_kapali", "")
            }

            checkUpdatesThrottled(prefs)
            Result.success()
        } catch (e: Exception) {
            Log.e(TAG, "doWork failed", e)
            recordSyncDiag(prefs, "hata", e.message ?: "Bilinmeyen hata")
            Result.retry()
        }
    }

    private fun checkUpdatesThrottled(prefs: android.content.SharedPreferences) {
        val lastCheckMs = prefs.getLong("last_update_check_ms", 0L)
        if (System.currentTimeMillis() - lastCheckMs <= 2L * 60L * 60L * 1000L) return
        prefs.edit().putLong("last_update_check_ms", System.currentTimeMillis()).apply()
        val curVer = try {
            applicationContext.packageManager.getPackageInfo(applicationContext.packageName, 0).versionName ?: "1.9.1"
        } catch (_: Exception) {
            "1.9.1"
        }
        val rel = KupurSyncJobService.checkLatestGithubRelease(curVer)
        if (rel.optBoolean("hasUpdate", false)) {
            val tag = rel.optString("tagName")
            val notifiedTag = prefs.getString("notified_update_tag", "")
            if (tag.isNotBlank() && tag != notifiedTag && NotificationHelper.canPostNotifications(applicationContext)) {
                val dlUrl = rel.optString("apkUrl", rel.optString("releaseUrl"))
                if (NotificationHelper.postUpdateNotification(applicationContext, tag, dlUrl)) {
                    prefs.edit().putString("notified_update_tag", tag).apply()
                }
            }
        }
    }

    private fun loadSeenIds(prefs: android.content.SharedPreferences, engine: FeedEngine): LinkedHashSet<String> {
        val seenIds = LinkedHashSet<String>()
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
        return seenIds
    }

    private fun saveSeenIds(prefs: android.content.SharedPreferences, seenIds: LinkedHashSet<String>) {
        val trimmed = seenIds.toList().takeLast(2500)
        val arr = JSONArray()
        for (s in trimmed) arr.put(s)
        prefs.edit().putString("seen_ids_json", arr.toString()).apply()
    }

    private fun recordSyncDiag(prefs: android.content.SharedPreferences, status: String, err: String) {
        prefs.edit()
            .putLong("last_sync_at_ms", System.currentTimeMillis())
            .putString("last_sync_status", status)
            .putString("last_sync_error", err.take(200))
            .apply()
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
}
