package com.safecordon.sosalarm

import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SosAlarmModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SosAlarm")

    Function("stopAlarm") {
      val context = appContext.reactContext
      if (context != null) {
        SosAlarmService.stopAlarm(context)
      }
      null
    }

    Function("getAndroidId") {
      val context = appContext.reactContext ?: return@Function null
      try {
        Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
          ?.trim()
          ?.takeIf { it.isNotEmpty() }
      } catch (_: Throwable) {
        null
      }
    }

    Function("isDndAccessGranted") {
      val context = appContext.reactContext
      if (context == null) {
        false
      } else {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.isNotificationPolicyAccessGranted == true
      }
    }

    Function("openDndAccessSettings") {
      val context = (appContext.currentActivity ?: appContext.reactContext) ?: return@Function false
      try {
        val detail = Intent("android.settings.NOTIFICATION_POLICY_ACCESS_DETAIL_SETTINGS")
          .setData(Uri.parse("package:${context.packageName}"))
        if (context !is Activity) detail.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
          context.startActivity(detail)
          return@Function true
        } catch (_: Throwable) {
          // Fall back to the DND access app list on OEMs without the detail page.
        }
        val list = Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
        if (context !is Activity) list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(list)
        true
      } catch (t: Throwable) {
        Log.e("SosAlarmModule", "Unable to open DND access settings", t)
        false
      }
    }
  }
}
