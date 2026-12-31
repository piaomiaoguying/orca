import { requireOptionalNativeModule } from 'expo-modules-core'

export type OrcaLocalAlertsTimerEvent = { readonly id: string }

export type OrcaLocalAlertsModule = {
  /** Starts the keep-alive foreground service; false when Android refused to start it. */
  start(): boolean
  stop(): boolean
  isRunning(): boolean
  /** Arms a one-shot native timer; the module emits onTimer with this id when it fires. */
  scheduleTimer?(id: string, delayMs: number): boolean
  cancelTimer?(id: string): boolean
  addListener?(
    eventName: 'onTimer',
    listener: (event: OrcaLocalAlertsTimerEvent) => void
  ): { remove(): void }
}

/** Null off Android and in a binary built before the module existed. */
export const OrcaLocalAlerts =
  requireOptionalNativeModule<OrcaLocalAlertsModule>('OrcaLocalAlerts')
