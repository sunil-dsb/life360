package com.safecordon.sosalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File

/**
 * Plays the SOS alarm directly on the alarm stream so it rings in silent,
 * vibrate, and Do Not Disturb modes. Runs as a mediaPlayback foreground
 * service started from the FCM service, so it works when the app is
 * backgrounded or swiped away.
 */
class SosAlarmService : Service() {
  companion object {
    private const val TAG = "SosAlarmService"
    private const val ACTION_START = "com.safecordon.sosalarm.action.START_ALARM"
    const val ACTION_STOP = "com.safecordon.sosalarm.action.STOP_ALARM"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_BODY = "body"
    private const val EXTRA_URL = "url"
    private const val EXTRA_EVENT_ID = "event_id"
    private const val CHANNEL_ID = "sos_alarm_service"
    private const val NOTIFICATION_ID = 9001
    private const val STOP_REQUEST_CODE = 9002
    private const val CONTENT_REQUEST_CODE = 9003
    private const val AUTO_STOP_MS = 120_000L
    private const val WAKE_LOCK_TIMEOUT_MS = 10 * 60 * 1000L

    fun startAlarm(
      context: Context,
      title: String,
      body: String,
      url: String,
      eventId: String?,
    ) {
      val intent = Intent(context, SosAlarmService::class.java).apply {
        action = ACTION_START
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_BODY, body)
        putExtra(EXTRA_URL, url)
        if (eventId != null) putExtra(EXTRA_EVENT_ID, eventId)
      }
      try {
        ContextCompat.startForegroundService(context, intent)
      } catch (t: Throwable) {
        Log.e(TAG, "Unable to start SOS alarm foreground service", t)
      }
    }

    fun stopAlarm(context: Context) {
      try {
        context.stopService(Intent(context, SosAlarmService::class.java))
      } catch (t: Throwable) {
        Log.w(TAG, "Unable to stop SOS alarm service", t)
      }
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable {
    Log.i(TAG, "SOS alarm auto-stop timeout reached")
    stopSelf()
  }

  private val audioAttributes: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ALARM)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()

  private var player: MediaPlayer? = null
  private var fallbackRingtone: Ringtone? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var audioFocusRequest: AudioFocusRequest? = null
  private var playbackStarted = false
  private var currentUrl = "safecordon://map"
  private var currentTitle = "SOS alert"
  private var currentBody = "A circle member needs help. Tap to see their location."
  private var savedInterruptionFilter: Int? = null
  private var changedInterruptionFilter = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }
      ?: "SOS alert"
    val body = intent?.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() }
      ?: "A circle member needs help. Tap to see their location."
    currentTitle = title
    currentBody = body
    currentUrl = intent?.getStringExtra(EXTRA_URL)?.takeIf { it.startsWith("safecordon://") }
      ?: "safecordon://map"

    val notification = buildNotification(title, body)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (t: Throwable) {
      Log.e(TAG, "startForeground failed", t)
    }

    if (!playbackStarted) {
      playbackStarted = true
      startPlayback()
      startVibration()
      startWakeLock()
    }

    scheduleAutoStop()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    mainHandler.removeCallbacksAndMessages(null)
    releasePlayback()
    stopVibration()
    releaseWakeLock()
    abandonAudioFocus()
    restoreLegacyDndFilter()
    try {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } catch (_: Throwable) {
    }
    super.onDestroy()
  }

  private fun scheduleAutoStop() {
    mainHandler.removeCallbacks(autoStopRunnable)
    mainHandler.postDelayed(autoStopRunnable, AUTO_STOP_MS)
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "SOS alarm ringing",
        NotificationManager.IMPORTANCE_HIGH,
      ).apply {
        description = "Ongoing alarm while an SOS is active"
        setSound(null, null)
        enableVibration(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setShowBadge(true)
      }
      nm.createNotificationChannel(channel)
    }
  }

  /**
   * Android 15+ (API 35+) blocks apps targeting 35+ from changing global DND
   * state. On Android 15+ the alarm plays on USAGE_ALARM, which the OS permits
   * in normal DND / Alarms-only modes. On Android 14 and below, apps with DND
   * access can temporarily clear a total-silence DND filter.
   */
  private fun bypassLegacyDndFilter() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    if (Build.VERSION.SDK_INT >= 35) return
    try {
      val nm = getSystemService(NotificationManager::class.java) ?: return
      if (!nm.isNotificationPolicyAccessGranted) return
      val filter = nm.currentInterruptionFilter
      if (filter != NotificationManager.INTERRUPTION_FILTER_ALL) {
        savedInterruptionFilter = filter
        nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL)
        changedInterruptionFilter = true
        Log.i(TAG, "Temporarily cleared DND interruption filter (was $filter)")
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Could not clear DND interruption filter", t)
      savedInterruptionFilter = null
      changedInterruptionFilter = false
    }
  }

  private fun restoreLegacyDndFilter() {
    if (!changedInterruptionFilter) return
    val previous = savedInterruptionFilter
    savedInterruptionFilter = null
    changedInterruptionFilter = false
    if (previous == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    try {
      val nm = getSystemService(NotificationManager::class.java) ?: return
      if (nm.isNotificationPolicyAccessGranted) {
        nm.setInterruptionFilter(previous)
        Log.i(TAG, "Restored DND interruption filter to $previous")
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Could not restore DND interruption filter", t)
    }
  }

  private fun resolveSmallIcon(): Int {
    val appIcon = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (appIcon != 0) appIcon else android.R.drawable.stat_sys_warning
  }

  private fun buildNotification(title: String, body: String): Notification {
    val contentIntent = PendingIntent.getActivity(
      this,
      CONTENT_REQUEST_CODE,
      buildOpenAppIntent(),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val stopIntent = PendingIntent.getBroadcast(
      this,
      STOP_REQUEST_CODE,
      Intent(this, SosAlarmActionReceiver::class.java).setAction(ACTION_STOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon())
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(true)
      .setContentIntent(contentIntent)
      .setDeleteIntent(stopIntent)
      .addAction(
        NotificationCompat.Action.Builder(
          android.R.drawable.ic_menu_close_clear_cancel,
          "Dismiss alarm",
          stopIntent,
        ).build(),
      )
      .build()
  }

  private fun buildOpenAppIntent(): Intent {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    return Intent(Intent.ACTION_VIEW, Uri.parse(currentUrl)).apply {
      if (launch?.component != null) component = launch.component
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_CLEAR_TOP,
      )
    }
  }

  private fun startPlayback() {
    val audioManager = getSystemService(AudioManager::class.java)
    bypassLegacyDndFilter()
    ensureAlarmVolumeAudible(audioManager)
    requestAudioFocus(audioManager)
    try {
      val mp = createAlarmPlayer()
      if (mp != null) {
        player = mp
        mp.start()
        Log.i(TAG, "SOS alarm playback started")
      } else {
        Log.w(TAG, "No alarm player available; using fallback ringtone")
        startFallbackRingtone()
      }
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to start SOS alarm playback", t)
      try {
        startFallbackRingtone()
      } catch (fallbackError: Throwable) {
        Log.e(TAG, "Fallback alarm ringtone failed", fallbackError)
      }
    }
  }

  private fun createAlarmPlayer(): MediaPlayer? {
    val resId = resources.getIdentifier("sos_alarm", "raw", packageName)
    if (resId != 0) {
      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(audioAttributes)
        val afd = resources.openRawResourceFd(resId)
        afd.use {
          mp.setDataSource(it.fileDescriptor, it.startOffset, it.length)
        }
        mp.isLooping = true
        mp.setVolume(1f, 1f)
        mp.prepare()
        return mp
      } catch (t: Throwable) {
        Log.w(TAG, "Direct raw playback failed; copying sound to cache", t)
      }

      try {
        val mp = MediaPlayer()
        mp.setAudioAttributes(audioAttributes)
        resources.openRawResource(resId).use { input ->
          val cached = File(cacheDir, "sos_alarm_playback.wav")
          cached.outputStream().use { output -> input.copyTo(output) }
          mp.setDataSource(cached.absolutePath)
        }
        mp.isLooping = true
        mp.setVolume(1f, 1f)
        mp.prepare()
        return mp
      } catch (t: Throwable) {
        Log.w(TAG, "Cached raw playback failed", t)
      }
    }
    return null
  }

  private fun startFallbackRingtone() {
    val ringtone = RingtoneManager.getRingtone(
      this,
      Settings.System.DEFAULT_ALARM_ALERT_URI,
    ) ?: return
    try {
      ringtone.audioAttributes = audioAttributes
    } catch (_: Throwable) {
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      try {
        ringtone.isLooping = true
      } catch (_: Throwable) {
      }
    }
    fallbackRingtone = ringtone
    ringtone.play()
  }

  private fun releasePlayback() {
    try {
      player?.let {
        if (it.isPlaying) it.stop()
        it.release()
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Error releasing MediaPlayer", t)
    } finally {
      player = null
    }
    try {
      fallbackRingtone?.stop()
    } catch (_: Throwable) {
    } finally {
      fallbackRingtone = null
    }
    playbackStarted = false
  }

  private fun ensureAlarmVolumeAudible(audioManager: AudioManager?) {
    if (audioManager == null) return
    try {
      if (audioManager.getStreamVolume(AudioManager.STREAM_ALARM) == 0) {
        val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_ALARM)
        val target = maxOf(1, max / 2)
        audioManager.setStreamVolume(AudioManager.STREAM_ALARM, target, 0)
        Log.i(TAG, "Raised alarm volume from 0 to $target")
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Could not raise alarm volume", t)
    }
  }

  private fun requestAudioFocus(audioManager: AudioManager?) {
    if (audioManager == null) return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(audioAttributes)
          .setAcceptsDelayedFocusGain(false)
          .setWillPauseWhenDucked(false)
          .setOnAudioFocusChangeListener { }
          .build()
        audioFocusRequest = request
        audioManager.requestAudioFocus(request)
      } else {
        @Suppress("DEPRECATION")
        audioManager.requestAudioFocus(
          null,
          AudioManager.STREAM_ALARM,
          AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
        )
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Audio focus request failed", t)
    }
  }

  private fun abandonAudioFocus() {
    val audioManager = getSystemService(AudioManager::class.java) ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        audioManager.abandonAudioFocus(null)
      }
    } catch (_: Throwable) {
    } finally {
      audioFocusRequest = null
    }
  }

  private fun startVibration() {
    try {
      val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = getSystemService(VibratorManager::class.java)
        vm?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return
      vibrator = vib
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vib.vibrate(VibrationEffect.createWaveform(longArrayOf(600, 400), 0))
      } else {
        @Suppress("DEPRECATION")
        vib.vibrate(longArrayOf(0, 600, 400), 0)
      }
    } catch (t: Throwable) {
      Log.w(TAG, "SOS alarm vibration failed", t)
    }
  }

  private fun stopVibration() {
    try {
      vibrator?.cancel()
    } catch (_: Throwable) {
    } finally {
      vibrator = null
    }
  }

  private fun startWakeLock() {
    try {
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      wakeLock = pm.newWakeLock(
        PowerManager.PARTIAL_WAKE_LOCK,
        "SafeCordon:SosAlarm",
      ).apply {
        setReferenceCounted(false)
        acquire(WAKE_LOCK_TIMEOUT_MS)
      }
    } catch (t: Throwable) {
      Log.w(TAG, "SOS alarm wake lock failed", t)
    }
  }

  private fun releaseWakeLock() {
    try {
      wakeLock?.let { if (it.isHeld) it.release() }
    } catch (_: Throwable) {
    } finally {
      wakeLock = null
    }
  }
}
