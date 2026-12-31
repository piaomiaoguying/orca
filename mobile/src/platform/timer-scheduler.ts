import { cancelNativeTimer, scheduleNativeTimer } from './native-background-timers'

// Injected timers cannot supply the Node-only __promisify__ member required by typeof setTimeout.
export type ScheduleTimer = (handler: () => void, ms: number) => ReturnType<typeof setTimeout>

// Fork build: defaults run on native timers while the local-alerts module is present, so the
// connection's liveness, retry and lease timers keep firing with the app in the background. Off
// Android (tests, web) they fall back to the platform timers.
export const defaultScheduleTimer: ScheduleTimer = (handler, ms) =>
  scheduleNativeTimer(handler, ms)
export const defaultCancelTimer: typeof clearTimeout = (handle) => {
  cancelNativeTimer(handle)
}
