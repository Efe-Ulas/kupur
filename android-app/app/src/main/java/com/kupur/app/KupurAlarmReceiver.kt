package com.kupur.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager

/**
 * Doze-piercing AlarmManager receiver:
 * Uses setAndAllowWhileIdle() (no special exact-alarm permission needed on Android 14/15)
 * to wake up every 15 minutes even when the phone is locked in deep Doze Mode,
 * then immediately triggers an expedited lightweight RSS-only alert scan via WorkManager.
 */
class KupurAlarmReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "KupurAlarm"
        private const val REQ_CODE_ALARM = 4709
        private const val UNIQUE_ALARM_WORK = "kupur_alarm_expedited_sync"
        const val ACTION_ALARM_SYNC = "com.kupur.app.ACTION_ALARM_SYNC"

        fun scheduleNextAlarm(context: Context, delayMinutes: Long = 15L) {
            try {
                val appCtx = context.applicationContext
                val prefs = appCtx.getSharedPreferences(NotificationHelper.PREFS_NAME, Context.MODE_PRIVATE)
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val intent = Intent(appCtx, KupurAlarmReceiver::class.java).apply {
                    action = ACTION_ALARM_SYNC
                }
                val pi = PendingIntent.getBroadcast(
                    appCtx,
                    REQ_CODE_ALARM,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                // If server-driven FCM push is confirmed active & synced, no local alarm wakeup is needed
                if (prefs.getBoolean("fcm_synced_ok", false) && !prefs.getString("fcm_token", "").isNullOrBlank()) {
                    am.cancel(pi)
                    prefs.edit().putBoolean("alarm_scheduled", false).apply()
                    return
                }

                val triggerAt = SystemClock.elapsedRealtime() + delayMinutes.coerceAtLeast(10L) * 60_000L
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
                prefs.edit().putBoolean("alarm_scheduled", true).apply()
            } catch (e: Exception) {
                Log.w(TAG, "scheduleNextAlarm failed: ${e.message}")
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        // Always chain the next 15-minute Doze-piercing wakeup first
        scheduleNextAlarm(appCtx, 15L)

        try {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<KupurSyncWorker>()
                .setConstraints(constraints)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .build()
            WorkManager.getInstance(appCtx).enqueueUniqueWork(
                UNIQUE_ALARM_WORK,
                ExistingWorkPolicy.REPLACE,
                req
            )
        } catch (e: Exception) {
            Log.e(TAG, "Failed to enqueue expedited sync from alarm", e)
        }
    }
}
