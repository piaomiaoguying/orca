@file:Suppress("DEPRECATION")

package expo.modules.orcalocalalerts

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * Fork build: a low-importance foreground service that keeps the app process alive while the app
 * is in the background, so the phone's desktop connection can keep delivering local notifications.
 * Android 14+ requires the specialUse type declared in this module's manifest.
 */
class OrcaLocalAlertsService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = true
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val notification = buildNotification()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Exception) {
      // Without the notification permission or an allowed start, keep the service attempt silent.
      stopSelf()
      return START_NOT_STICKY
    }
    // Fork build: keep the CPU awake (and with it the desktop socket and its pings) while the
    // screen is off; the lock is released with the service.
    acquireWakeLock()
    return START_STICKY
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) {
      return
    }
    try {
      val power = getSystemService(Context.POWER_SERVICE) as PowerManager
      val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "orca-local-alerts:connection")
      lock.setReferenceCounted(false)
      lock.acquire()
      wakeLock = lock
    } catch (_: Exception) {
      // A refused wake lock only leaves CPU sleep behaviour to the system.
    }
  }

  override fun onDestroy() {
    running = false
    try {
      wakeLock?.let { if (it.isHeld) it.release() }
    } catch (_: Exception) {
      // Releasing a lock the system already cleared is harmless to ignore.
    }
    wakeLock = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      stopForeground(true)
    }
    super.onDestroy()
  }

  private fun buildNotification(): Notification {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        getString(R.string.orca_local_alerts_channel_name),
        NotificationManager.IMPORTANCE_LOW
      )
      channel.setShowBadge(false)
      channel.setSound(null, null)
      channel.enableVibration(false)
      manager.createNotificationChannel(channel)
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val contentIntent = launch?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      Notification.Builder(this)
    }
    builder
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setContentTitle(getString(R.string.orca_local_alerts_title))
      .setContentText(getString(R.string.orca_local_alerts_text))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_SERVICE)
    if (contentIntent != null) {
      builder.setContentIntent(contentIntent)
    }
    return builder.build()
  }

  companion object {
    @Volatile
    var running: Boolean = false
      private set

    private const val CHANNEL_ID = "orca-local-alerts-connection"
    private const val NOTIFICATION_ID = 7311

    fun start(context: Context): Boolean {
      val intent = Intent(context, OrcaLocalAlertsService::class.java)
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    fun stop(context: Context): Boolean {
      return try {
        context.stopService(Intent(context, OrcaLocalAlertsService::class.java))
        true
      } catch (_: Exception) {
        false
      }
    }
  }
}
