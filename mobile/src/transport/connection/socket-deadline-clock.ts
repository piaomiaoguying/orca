import { LOCAL_ALERT_FORK } from '../../local-alert-fork'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'

type SocketDeadlineClockReading = { wallMs: number; monotonicMs: number }

let outsideForegroundSince: SocketDeadlineClockReading | null = null
let inBackground = false
let wasBackgrounded = false
let lastBackgroundResumeAt: number | null = null
let completedSleepGapMs = 0
const backgroundListeners = createListenerSet()

function readSocketDeadlineClock(): SocketDeadlineClockReading {
  return { wallMs: Date.now(), monotonicMs: performance.now() }
}

function sleepGapMs(start: SocketDeadlineClockReading, end: SocketDeadlineClockReading): number {
  return Math.max(0, end.wallMs - start.wallMs - (end.monotonicMs - start.monotonicMs))
}

function totalSleepGapMs(now: SocketDeadlineClockReading): number {
  return (
    completedSleepGapMs + (outsideForegroundSince ? sleepGapMs(outsideForegroundSince, now) : 0)
  )
}

export function recordSocketDeadlineAppState(state: string | null | undefined): void {
  const prevInBackground = inBackground
  if (state === 'background') {
    inBackground = true
    wasBackgrounded = true
  } else if (state === 'inactive') {
    // Keep background true across iOS's background -> inactive -> active resume until active records resume and nudges reconnects.
    inBackground = wasBackgrounded
  } else {
    inBackground = false
  }
  if (state === 'background' || state === 'inactive') {
    outsideForegroundSince ??= readSocketDeadlineClock()
  } else if (state === 'active') {
    if (outsideForegroundSince) {
      completedSleepGapMs += sleepGapMs(outsideForegroundSince, readSocketDeadlineClock())
      outsideForegroundSince = null
    }
    if (wasBackgrounded) {
      wasBackgrounded = false
      lastBackgroundResumeAt = Date.now()
      backgroundListeners.notify()
      return
    }
  }
  if (inBackground !== prevInBackground) {
    backgroundListeners.notify()
  }
}

export function isAppOutsideForeground(): boolean {
  return outsideForegroundSince !== null
}

export function isAppInBackground(): boolean {
  return inBackground
}

// Fork build: Android keeps the desktop link alive while the app is backgrounded (a foreground
// service holds the process; see local-alert-fork.ts), so the reconnect schedule must neither
// pause nor defer retries for background state. Everything else that reads the app's foreground
// state (calm connection UI, socket deadline sleep-gap accounting) still sees the real state.
export function pauseReconnectInBackground(): boolean {
  return !LOCAL_ALERT_FORK && isAppInBackground()
}

export function reconnectOutsideForeground(): boolean {
  return !LOCAL_ALERT_FORK && isAppOutsideForeground()
}

export function getLastBackgroundResumeAt(): number | null {
  return lastBackgroundResumeAt
}

export const subscribeAppBackgroundState = backgroundListeners.subscribe

export function startSocketDeadlineClock(): () => number {
  const armed = readSocketDeadlineClock()
  const armedSleepGapMs = totalSleepGapMs(armed)
  return () => {
    const now = readSocketDeadlineClock()
    const monotonicElapsedMs = now.monotonicMs - armed.monotonicMs
    // Only background segments can supplement native clocks that pause during device sleep.
    return monotonicElapsedMs + Math.max(0, totalSleepGapMs(now) - armedSleepGapMs)
  }
}
