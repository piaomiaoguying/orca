import {
  OrcaLocalAlerts,
  type OrcaLocalAlertsModule,
  type OrcaLocalAlertsTimerEvent
} from '../../modules/orca-local-alerts/src'

// Fork build: React Native's own JavaScript timers are driven by Android's Choreographer frame
// callbacks, which stop while the app is paused or the screen is off. Connection watchdogs and
// reconnect/lease timers must keep firing in the background (the foreground service holds the
// process), so they run on a native handler and signal the JS thread through a module event.

type TimerHandle = ReturnType<typeof setTimeout>
type TimerEntry = {
  readonly nativeId: string
  readonly handler: () => void
  readonly repeatingMs: number | null
  active: boolean
}

const entries = new Map<number, TimerEntry>()
const handlesByNativeId = new Map<string, number>()
let nextHandle = 1
let nextNativeId = 1
let listening = false

function nativeTimerModule(): OrcaLocalAlertsModule | null {
  const alerts = OrcaLocalAlerts
  if (
    !alerts ||
    typeof alerts.scheduleTimer !== 'function' ||
    typeof alerts.cancelTimer !== 'function' ||
    typeof alerts.addListener !== 'function'
  ) {
    return null
  }
  return alerts
}

function listen(alerts: OrcaLocalAlertsModule): void {
  if (listening) {
    return
  }
  listening = true
  alerts.addListener?.('onTimer', (event: OrcaLocalAlertsTimerEvent) => {
    const handle = handlesByNativeId.get(event.id)
    if (handle === undefined) {
      return
    }
    handlesByNativeId.delete(event.id)
    const entry = entries.get(handle)
    if (!entry || !entry.active) {
      return
    }
    if (entry.repeatingMs !== null) {
      // A native timer is single-shot: arm the next interval before running the callback, so a
      // callback that cancels the interval clears the newly armed timer.
      handlesByNativeId.set(entry.nativeId, handle)
      alerts.scheduleTimer?.(entry.nativeId, entry.repeatingMs)
    } else {
      entries.delete(handle)
      entry.active = false
    }
    try {
      entry.handler()
    } catch (error) {
      console.warn('[timers] Native background timer handler failed', error)
    }
  })
}

export function scheduleNativeTimer(handler: () => void, ms: number): TimerHandle {
  const alerts = nativeTimerModule()
  if (!alerts) {
    return setTimeout(handler, ms)
  }
  listen(alerts)
  // Negative handles cannot collide with React Native's own positive timer ids.
  const handle = -nextHandle++
  const nativeId = `t${nextNativeId++}`
  entries.set(handle, { nativeId, handler, repeatingMs: null, active: true })
  handlesByNativeId.set(nativeId, handle)
  if (alerts.scheduleTimer?.(nativeId, Math.max(0, ms)) !== true) {
    entries.delete(handle)
    handlesByNativeId.delete(nativeId)
    return setTimeout(handler, ms)
  }
  return handle as unknown as TimerHandle
}

export function cancelNativeTimer(handle: TimerHandle | null | undefined): void {
  if (handle == null) {
    return
  }
  const numeric = handle as unknown as number
  if (typeof numeric !== 'number' || numeric >= 0) {
    clearTimeout(handle)
    return
  }
  const entry = entries.get(numeric)
  if (!entry) {
    return
  }
  entries.delete(numeric)
  entry.active = false
  handlesByNativeId.delete(entry.nativeId)
  nativeTimerModule()?.cancelTimer?.(entry.nativeId)
}

export function scheduleRepeatingTimer(handler: () => void, ms: number): TimerHandle {
  const alerts = nativeTimerModule()
  if (!alerts) {
    return setInterval(handler, ms) as unknown as TimerHandle
  }
  listen(alerts)
  const handle = -nextHandle++
  const nativeId = `t${nextNativeId++}`
  entries.set(handle, { nativeId, handler, repeatingMs: Math.max(0, ms), active: true })
  handlesByNativeId.set(nativeId, handle)
  if (alerts.scheduleTimer?.(nativeId, Math.max(0, ms)) !== true) {
    entries.delete(handle)
    handlesByNativeId.delete(nativeId)
    return setInterval(handler, ms) as unknown as TimerHandle
  }
  return handle as unknown as TimerHandle
}

export function cancelRepeatingTimer(handle: TimerHandle | null | undefined): void {
  if (handle == null) {
    return
  }
  const numeric = handle as unknown as number
  if (typeof numeric !== 'number' || numeric >= 0) {
    clearInterval(handle as unknown as ReturnType<typeof setInterval>)
    return
  }
  cancelNativeTimer(handle)
}
