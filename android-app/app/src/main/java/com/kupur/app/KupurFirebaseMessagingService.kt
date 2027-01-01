package com.kupur.app

import android.content.Context
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONArray
import java.util.concurrent.Executors

/**
 * Receives high-priority Firebase Cloud Messaging (FCM) pushes from Cloudflare Worker Cron
 * even when KÜPÜR is completely closed, swiped from Recents, or in Android Doze Mode.
 */
class KupurFirebaseMessagingService : FirebaseMessagingService() {

    companion object {
        private const val TAG = "KupurFCM"
        private val syncExecutor = Executors.newSingleThreadExecutor()
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "FCM token refreshed")
        val prefs = getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString("fcm_token", token).apply()
        syncExecutor.execute {
            NotificationHelper.syncFcmSubscriptionToWorker(applicationContext, token)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        val title = data["title"] ?: message.notification?.title ?: "KÜPÜR · Yeni Konu Haberi"
        val body = data["body"] ?: message.notification?.body ?: ""
        val articleId = data["articleId"] ?: ""
        val topicLabel = data["topicLabel"] ?: ""
        val sourceName = data["sourceName"] ?: "KÜPÜR"

        if (body.isBlank() && title.isBlank()) return

        val posted = NotificationHelper.postArticleNotification(
            context = applicationContext,
            title = title,
            body = body,
            articleId = articleId,
            topicLabel = topicLabel,
            sourceName = sourceName,
            recordInInbox = true
        )

        if (posted && articleId.isNotBlank()) {
            recordSeenId(articleId)
        }
    }

    private fun recordSeenId(articleId: String) {
        try {
            val prefs = getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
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
}
