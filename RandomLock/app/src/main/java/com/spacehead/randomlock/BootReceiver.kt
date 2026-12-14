package com.spacehead.randomlock

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // On a locked boot (before first unlock) credential storage isn't available yet;
        // BOOT_COMPLETED follows after unlock, so ignore the early one.
        val um = context.getSystemService(android.os.UserManager::class.java)
        if (!um.isUserUnlocked) return
        if (Prefs.enabled(context)) ShuffleService.start(context)
    }
}
