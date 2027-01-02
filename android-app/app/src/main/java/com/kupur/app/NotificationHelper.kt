package com.kupur.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * Shared notification channels, permission checks, monochrome icon notifications,
 * seen-ID deduplication, background inbox persistence (synced back to WebView),
 * and canonical single-deviceId Cloudflare FCM registration sync.
 */
object NotificationHelper {
    private const val TAG = "KupurNotif"
    const val PREFS_NAME = "kupur_alerts"
    const val CHANNEL_ALERTS = "kupur_topic_alerts"
    const val CHANNEL_UPDATES = "kupur_app_updates"
    const val PUSH_WORKER_URL = "https://kupur-rss-proxy.efecanaz36.workers.dev"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ALERTS, "Konu Bildirimleri", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Seçtiğiniz konularda yeni haber geldiğinde bildirim verir."
                }
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_UPDATES, "Uygulama Güncellemeleri", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Yeni KÜPÜR sürümü yayınlandığında haber verir."
                }
            )
        }
    }

    fun canPostNotifications(context: Context): Boolean {
        val permOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        return permOk && NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun isArticleSeen(context: Context, articleId: String): Boolean {
        if (articleId.isBlank()) return false
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val saved = prefs.getString("seen_ids_json", "[]") ?: "[]"
            val arr = JSONArray(saved)
            for (i in 0 until arr.length()) {
                if (arr.optString(i) == articleId) return true
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    fun recordSeenId(context: Context, articleId: String) {
        if (articleId.isBlank()) return
        try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val saved = prefs.getString("seen_ids_json", "[]") ?: "[]"
            val arr = try { JSONArray(saved) } catch (_: Exception) { JSONArray() }
            val list = LinkedHashSet<String>()
            for (i in 0 until arr.length()) {
                val id = arr.optString(i)
                if (id.isNotBlank()) list.add(id)
            }
            list.add(articleId)
            val trimmed = list.toList().takeLast(2500)
            val out = JSONArray()
            for (id in trimmed) out.put(id)
            prefs.edit().putString("seen_ids_json", out.toString()).apply()
        } catch (e: Exception) {
            Log.w(TAG, "recordSeenId failed: ${e.message}")
        }
    }

    fun postArticleNotification(
        context: Context,
        title: String,
        body: String,
        articleId: String,
        topicLabel: String = "",
        sourceName: String = "KÜPÜR",
        recordInInbox: Boolean = true,
        articleUrl: String = "",
        lines: List<String> = emptyList(),
        extraCount: Int = 0
    ): Boolean {
        ensureChannels(context)
        if (recordInInbox) {
            appendBackgroundInbox(context, articleId, body.ifBlank { title }, sourceName, topicLabel, articleUrl)
        }
        if (!canPostNotifications(context)) {
            Log.w(TAG, "Notification skipped: permission/notifications disabled")
            return false
        }
        return try {
            val tapIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (articleId.isNotBlank()) putExtra("article_id", articleId)
                if (articleUrl.startsWith("http://") || articleUrl.startsWith("https://")) {
                    putExtra("article_url", articleUrl)
                }
            }
            val notifId = if (articleId.isNotBlank()) {
                (articleId.hashCode() and 0x7FFFFFFF)
            } else {
                (System.currentTimeMillis() % 100000).toInt()
            }
            val pi = PendingIntent.getActivity(
                context,
                notifId,
                tapIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
                .setSmallIcon(R.drawable.ic_stat_kupur)
                .setContentTitle(title.take(110))
                .setContentText(body.take(200))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)

            if (lines.size > 1) {
                val inboxStyle = NotificationCompat.InboxStyle()
                    .setBigContentTitle(title.take(110))
                for (ln in lines.take(4)) {
                    if (ln.isNotBlank()) inboxStyle.addLine(ln.take(160))
                }
                if (extraCount > 0) {
                    inboxStyle.setSummaryText("+$extraCount haber daha · KÜPÜR")
                }
                builder.setStyle(inboxStyle)
            } else {
                builder.setStyle(NotificationCompat.BigTextStyle().bigText(body.take(360)))
            }

            NotificationManagerCompat.from(context).notify(notifId, builder.build())
            true
        } catch (e: Exception) {
            Log.e(TAG, "postArticleNotification failed", e)
            false
        }
    }

    fun postUpdateNotification(context: Context, tag: String, downloadUrl: String): Boolean {
        ensureChannels(context)
        if (!canPostNotifications(context)) return false
        if (!downloadUrl.startsWith("https://") && !downloadUrl.startsWith("http://")) return false
        return try {
            val tapIntent = Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            val pi = PendingIntent.getActivity(
                context,
                99881,
                tapIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val builder = NotificationCompat.Builder(context, CHANNEL_UPDATES)
                .setSmallIcon(R.drawable.ic_stat_kupur)
                .setContentTitle("KÜPÜR Yeni Sürüm Hazır ($tag)")
                .setContentText("Yeni sürüm yayınlandı. Güncellemek için dokunun.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
            NotificationManagerCompat.from(context).notify(99881, builder.build())
            true
        } catch (e: Exception) {
            Log.e(TAG, "postUpdateNotification failed", e)
            false
        }
    }

    fun appendBackgroundInbox(
        context: Context,
        articleId: String,
        title: String,
        sourceName: String,
        topicLabel: String,
        articleUrl: String = ""
    ) {
        try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val curRaw = prefs.getString("bg_inbox_json", "[]") ?: "[]"
            val arr = try { JSONArray(curRaw) } catch (_: Exception) { JSONArray() }
            val entry = JSONObject()
                .put("id", articleId.ifBlank { "bg-${System.currentTimeMillis()}" })
                .put("title", title.take(220))
                .put("sourceName", sourceName.ifBlank { "KÜPÜR" })
                .put("topicLabel", topicLabel.ifBlank { "Konu Bildirimi" })
                .put("url", articleUrl)
                .put("timestamp", System.currentTimeMillis() / 1000L)
            val out = JSONArray()
            out.put(entry)
            val limit = minOf(arr.length(), 40)
            for (i in 0 until limit) {
                val item = arr.optJSONObject(i) ?: continue
                if (item.optString("id") != entry.optString("id")) out.put(item)
            }
            prefs.edit().putString("bg_inbox_json", out.toString()).apply()
        } catch (e: Exception) {
            Log.e(TAG, "appendBackgroundInbox failed", e)
        }
    }

    fun drainBackgroundInboxJson(context: Context): String {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val raw = prefs.getString("bg_inbox_json", "[]") ?: "[]"
            prefs.edit().remove("bg_inbox_json").apply()
            raw
        } catch (_: Exception) {
            "[]"
        }
    }

    fun getOrCreateDeviceId(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getString("device_id", "") ?: ""
        if (existing.isNotBlank()) return existing
        val created = "kupur_and_${UUID.randomUUID().toString().replace("-", "").take(18)}"
        prefs.edit().putString("device_id", created).apply()
        return created
    }

    fun getOrCreateDeviceSecret(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getString("device_secret", "") ?: ""
        if (existing.isNotBlank()) return existing
        val created = "${UUID.randomUUID().toString().replace("-", "")}${UUID.randomUUID().toString().replace("-", "").take(16)}"
        prefs.edit().putString("device_secret", created).apply()
        return created
    }

    /** Syncs FCM token + saved topic prefs directly to Cloudflare Worker KV using the single canonical deviceId. */
    fun syncFcmSubscriptionToWorker(context: Context, fcmTokenOverride: String = ""): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val token = fcmTokenOverride.ifBlank { prefs.getString("fcm_token", "") ?: "" }
        if (token.isBlank()) {
            prefs.edit().putBoolean("fcm_synced_ok", false).apply()
            return false
        }
        val prefsJson = prefs.getString("prefs_json", "") ?: ""
        val cfg = try {
            if (prefsJson.isNotBlank()) JSONObject(prefsJson) else JSONObject().put("enabled", false)
        } catch (_: Exception) {
            JSONObject().put("enabled", false)
        }
        val enabled = cfg.optBoolean("enabled", false)
        val deviceId = getOrCreateDeviceId(context)
        val deviceSecret = getOrCreateDeviceSecret(context)

        val payload = JSONObject()
            .put("deviceId", deviceId)
            .put("deviceSecret", deviceSecret)
            .put("kind", "fcm")
            .put("fcmToken", token)
            .put("enabled", enabled)
            .put("topics", cfg.optJSONArray("topics") ?: JSONArray())
            .put("customKeywords", cfg.optJSONArray("customKeywords") ?: JSONArray())
            .put("disabledSources", cfg.optJSONArray("disabledSources") ?: JSONArray())

        return try {
            val endpoint = if (enabled) "$PUSH_WORKER_URL/push/subscribe" else "$PUSH_WORKER_URL/push/unsubscribe"
            val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 10000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("User-Agent", "KupurAndroid/2.1.1")
            }
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            conn.disconnect()
            val ok = code in 200..299
            prefs.edit()
                .putBoolean("fcm_synced_ok", ok && enabled)
                .putString("fcm_last_error", if (ok) "" else "HTTP $code")
                .apply()
            ok && enabled
        } catch (e: Exception) {
            Log.w(TAG, "FCM worker sync failed: ${e.message}")
            prefs.edit()
                .putBoolean("fcm_synced_ok", false)
                .putString("fcm_last_error", (e.message ?: "Bağlantı hatası").take(140))
                .apply()
            false
        }
    }
}
