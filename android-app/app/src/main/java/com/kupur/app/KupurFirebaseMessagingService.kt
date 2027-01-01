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
 * Supports expandable InboxStyle multi-headline digests & deduplicates against local seen_ids_json.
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
        val title = data["title"] ?: message.notification?.title ?: "KÜPÜR · Gündemden Öne Çıkan"
        val body = data["body"] ?: message.notification?.body ?: ""
        val articleId = data["articleId"] ?: ""
        val topicLabel = data["topicLabel"] ?: ""
        val sourceName = data["sourceName"] ?: "KÜPÜR"
        val articleUrl = data["url"] ?: ""
        val extraCount = (data["extraCount"] ?: "0").toIntOrNull() ?: 0

        val lines = mutableListOf<String>()
        val linesRaw = data["linesJson"] ?: ""
        if (linesRaw.isNotBlank()) {
            try {
                val arr = JSONArray(linesRaw)
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i).trim()
                    if (s.isNotBlank()) lines.add(s)
                }
            } catch (_: Exception) {
            }
        }

        if (body.isBlank() && title.isBlank()) return

        // Prevent duplicate notification if WorkManager or foreground already notified this article
        if (articleId.isNotBlank() && NotificationHelper.isArticleSeen(applicationContext, articleId)) {
            Log.i(TAG, "Skipping duplicate FCM article: $articleId")
            return
        }

        val posted = NotificationHelper.postArticleNotification(
            context = applicationContext,
            title = title,
            body = body,
            articleId = articleId,
            topicLabel = topicLabel,
            sourceName = sourceName,
            recordInInbox = true,
            articleUrl = articleUrl,
            lines = lines,
            extraCount = extraCount
        )

        if (posted && articleId.isNotBlank()) {
            NotificationHelper.recordSeenId(applicationContext, articleId)
        }
    }
}
