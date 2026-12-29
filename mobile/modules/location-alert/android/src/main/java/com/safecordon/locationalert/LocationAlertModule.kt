package com.safecordon.locationalert

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LocationAlertModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LocationAlert")

    Function("setLocationAlertsEnabled") { enabled: Boolean ->
      val context = appContext.reactContext
      if (context != null) {
        LocationBlockedNotifications.setEnabled(context, enabled)
        // Reconcile immediately so arming with services already off posts
        // (and arming with services on clears any stale entry).
        if (enabled) {
          LocationBlockedNotifications.sync(context)
        }
      }
      null
    }

    Function("dismissLocationServicesNotification") {
      val context = appContext.reactContext
      if (context != null) {
        LocationBlockedNotifications.cancelServices(context)
      }
      null
    }
  }
}
