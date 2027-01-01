package com.safecordon.sosalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class SosAlarmActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action == SosAlarmService.ACTION_STOP) {
      SosAlarmService.stopAlarm(context)
    }
  }
}
