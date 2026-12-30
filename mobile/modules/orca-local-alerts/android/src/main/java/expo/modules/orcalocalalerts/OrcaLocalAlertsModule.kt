package expo.modules.orcalocalalerts

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OrcaLocalAlertsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OrcaLocalAlerts")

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
  }
}
