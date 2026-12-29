package com.safecordon.locationalert

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat

/**
 * Posts/cancels the sticky "location services are off" shade notification.
 *
 * Identity contract with the JS side: Expo posts notifications with
 * `notify(tag = identifier, id = 0)`, so using the same tag ("location-blocked-services")
 * and id 0 here means the native receiver and JS replace/cancel each other's
 * entry instead of stacking duplicates. Channel matches the JS
 * "location-alerts" channel (IMPORTANCE_DEFAULT, so it sits in the regular
 * shade section instead of Silent; a dedicated id because Android channels
 * are immutable once created on a device).
 */
object LocationBlockedNotifications {
  const val CHANNEL_ID = "location-alerts"
  const val TAG_SERVICES = "location-blocked-services"
  const val NOTIFICATION_ID = 0

  private const val BODY =
    "You've turned off location services, which has disabled SafeCordon. " +
      "Turn location services on to reconnect."
  private const val PREFS_NAME = "location_alert_prefs"
  private const val KEY_ENABLED = "alerts_enabled"

  fun isEnabled(context: Context): Boolean =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getBoolean(KEY_ENABLED, false)

  fun setEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_ENABLED, enabled)
      .apply()
    if (!enabled) {
      cancelServices(context)
    }
  }

  /** Mirrors the JS hasLocationSettings check: master switch + network provider. */
  fun isServicesOff(context: Context): Boolean {
    val manager =
      context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
    val masterEnabled = LocationManagerCompat.isLocationEnabled(manager)
    val networkEnabled = try {
      manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    } catch (_: Throwable) {
      false
    }
    return !masterEnabled || !networkEnabled
  }

  /** Reconcile the shade entry with the current provider state. */
  fun sync(context: Context) {
    if (isServicesOff(context)) {
      postServices(context)
    } else {
      cancelServices(context)
    }
  }

  fun postServices(context: Context) {
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
    ) {
      return
    }
    val manager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    ensureChannel(manager)

    val launchIntent =
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      } ?: return
    val pendingIntent = PendingIntent.getActivity(
      context,
      0,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val smallIcon = context.resources.getIdentifier(
      "notification_icon",
      "drawable",
      context.packageName
    ).takeIf { it != 0 } ?: context.applicationInfo.icon

    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon)
      .setContentTitle("SafeCordon")
      .setContentText(BODY)
      .setStyle(NotificationCompat.BigTextStyle().bigText(BODY))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(false)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setColor(0xFF240047.toInt())
      .setContentIntent(pendingIntent)
      .build()

    manager.notify(TAG_SERVICES, NOTIFICATION_ID, notification)
  }

  fun cancelServices(context: Context) {
    val manager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    manager.cancel(TAG_SERVICES, NOTIFICATION_ID)
  }

  private fun ensureChannel(manager: NotificationManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Location alerts",
        NotificationManager.IMPORTANCE_DEFAULT
      )
      // Regular shade section, but silent: no sound, no heads-up peek.
      channel.setSound(null, null)
      manager.createNotificationChannel(channel)
    }
  }
}
