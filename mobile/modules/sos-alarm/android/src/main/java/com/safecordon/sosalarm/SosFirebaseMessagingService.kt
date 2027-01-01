package com.safecordon.sosalarm

import android.content.Intent
import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Intercepts SOS FCM messages before Firebase/Expo displays them so the
 * native alarm service can ring regardless of ringer mode / Do Not Disturb.
 * All non-SOS traffic (place alerts, token refresh, etc.) is delegated to Expo.
 */
class SosFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun handleIntent(intent: Intent?) {
    if (intent != null) {
      try {
        val extras = intent.extras
        val action = intent.action
        if (
          extras != null &&
          (action == "com.google.android.c2dm.intent.RECEIVE" ||
            action == "com.google.firebase.messaging.RECEIVE_DIRECT_BOOT")
        ) {
          val remote = RemoteMessage(extras)
          val data = remote.data
          if (data["type"] == "sos_cancelled") {
            Log.i(TAG, "SOS cancel received; stopping alarm service")
            SosAlarmService.stopAlarm(applicationContext)
            return
          }
          if (data["type"] == "sos") {
            val notification = remote.notification
            val title = data["title"]?.takeIf { it.isNotBlank() }
              ?: notification?.title?.takeIf { it.isNotBlank() }
              ?: "SOS alert"
            val body = data["body"]?.takeIf { it.isNotBlank() }
              ?: notification?.body?.takeIf { it.isNotBlank() }
              ?: "A circle member needs help. Tap to see their location."
            val url = data["url"]?.takeIf { it.startsWith("safecordon://") }
              ?: "safecordon://map"
            val senderName = data["display_name"]?.takeIf { it.isNotBlank() }
            Log.i(TAG, "SOS FCM received; starting alarm service")
            SosAlarmService.startAlarm(
              applicationContext,
              title,
              body,
              url,
              data["event_id"],
              senderName,
            )
            return
          }
        }
      } catch (t: Throwable) {
        Log.e(TAG, "Failed while inspecting FCM intent", t)
      }
    }
    super.handleIntent(intent)
  }

  companion object {
    private const val TAG = "SosMessagingService"
  }
}
