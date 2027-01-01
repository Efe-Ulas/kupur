package com.kupur.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Re-schedules KÜPÜR WorkManager background news & update sync after phone reboot or app update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED || intent?.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            KupurSyncWorker.schedulePeriodicSync(context.applicationContext)
        }
    }
}
