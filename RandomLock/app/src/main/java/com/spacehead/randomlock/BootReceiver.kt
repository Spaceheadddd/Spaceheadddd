package com.spacehead.randomlock

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.spacehead.randomlock.Store.enabled

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (context.enabled && Store.images(context).isNotEmpty()) ShuffleService.start(context)
    }
}
