package expo.modules.orcalocalalerts

import android.os.Handler
import android.os.HandlerThread
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap

class OrcaLocalAlertsModule : Module() {
  // React Native's own JS timers follow the Choreographer frame callbacks, which stop while the
  // app is paused or the screen is off. Fork build: connection watchdogs, reconnect backoff and
  // lease timers ask this module for native handler timers instead and receive onTimer events on
  // the JS thread, so the desktop link keeps being maintained in the background.
  private var timerThread: HandlerThread? = null
  private var timerHandler: Handler? = null
  private val pendingTimers = ConcurrentHashMap<String, Runnable>()

  private fun ensureHandler(): Handler {
    val existing = timerHandler
    if (existing != null) {
      return existing
    }
    val thread = HandlerThread("orca-local-timers").also { it.start() }
    val handler = Handler(thread.looper)
    timerThread = thread
    timerHandler = handler
    return handler
  }

  private fun cancelAllTimers() {
    val handler = timerHandler
    if (handler != null) {
      for (runnable in pendingTimers.values) {
        handler.removeCallbacks(runnable)
      }
    }
    pendingTimers.clear()
  }

  override fun definition() = ModuleDefinition {
    Name("OrcaLocalAlerts")

    Events("onTimer")

    OnDestroy {
      cancelAllTimers()
      timerHandler = null
      timerThread?.quitSafely()
      timerThread = null
    }

    // Starts the background keep-alive; returns false when Android refused to start it.
    Function("start") {
      val context = appContext.reactContext ?: return@Function false
      OrcaLocalAlertsService.start(context)
    }

    Function("stop") {
      val context = appContext.reactContext ?: return@Function false
      OrcaLocalAlertsService.stop(context)
    }

    Function("isRunning") { OrcaLocalAlertsService.running }

    // Arms a one-shot native timer; onTimer carries the id back to JS when it fires.
    Function("scheduleTimer") { id: String, delayMs: Double ->
      try {
        val handler = ensureHandler()
        val previous = pendingTimers.remove(id)
        if (previous != null) {
          handler.removeCallbacks(previous)
        }
        val runnable = Runnable {
          pendingTimers.remove(id)
          sendEvent("onTimer", mapOf("id" to id))
        }
        pendingTimers[id] = runnable
        handler.postDelayed(runnable, delayMs.toLong().coerceAtLeast(0L))
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("cancelTimer") { id: String ->
      val runnable = pendingTimers.remove(id) ?: return@Function false
      timerHandler?.removeCallbacks(runnable)
      true
    }
  }
}
