package com.safecordon.locationalert

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.location.LocationManager

/**
 * Fires on every enabled-provider change, including when the app process is
 * dead (manifest-declared). Posts the sticky services-off notification while
 * alerts are armed, and cancels it as soon as providers are back on.
 */
class LocationProviderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != LocationManager.PROVIDERS_CHANGED_ACTION) return
    if (!LocationBlockedNotifications.isEnabled(context)) return
    LocationBlockedNotifications.sync(context)
  }
}
