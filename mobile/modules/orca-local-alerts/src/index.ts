import { requireOptionalNativeModule } from 'expo-modules-core'

export type OrcaLocalAlertsModule = {
  /** Starts the keep-alive foreground service; false when Android refused to start it. */
  start(): boolean
  stop(): boolean
  isRunning(): boolean
}

/** Null off Android and in a binary built before the module existed. */
export const OrcaLocalAlerts =
  requireOptionalNativeModule<OrcaLocalAlertsModule>('OrcaLocalAlerts')
