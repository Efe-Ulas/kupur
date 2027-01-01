package com.kupur.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Re-schedules KÜPÜR WorkManager + Doze-piercing AlarmManager sync after reboot or update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED || intent?.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val appCtx = context.applicationContext
            KupurSyncWorker.schedulePeriodicSync(appCtx)
            KupurAlarmReceiver.scheduleNextAlarm(appCtx, 10L)
        }
    }
}
