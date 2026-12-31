import { beforeEach, describe, expect, it, vi } from 'vitest'

const alerts = vi.hoisted(() => ({
  listeners: new Set<(event: { id: string }) => void>(),
  scheduled: [] as { id: string; delayMs: number }[],
  cancelled: [] as string[],
  nextId: 1,
  failNext: false
}))

vi.mock('../../modules/orca-local-alerts/src', () => ({
  OrcaLocalAlerts: {
    addListener: (name: string, listener: (event: { id: string }) => void) => {
      if (name === 'onTimer') {
        alerts.listeners.add(listener)
      }
      return { remove: () => alerts.listeners.delete(listener) }
    },
    scheduleTimer: (id: string, delayMs: number) => {
      if (alerts.failNext) {
        alerts.failNext = false
        return false
      }
      alerts.scheduled.push({ id, delayMs })
      return true
    },
    cancelTimer: (id: string) => {
      alerts.cancelled.push(id)
      return true
    }
  }
}))

import {
  cancelNativeTimer,
  cancelRepeatingTimer,
  scheduleNativeTimer,
  scheduleRepeatingTimer
} from './native-background-timers'

function fire(id: string): void {
  for (const listener of alerts.listeners) {
    listener({ id })
  }
}

beforeEach(() => {
  alerts.scheduled.length = 0
  alerts.cancelled.length = 0
  alerts.failNext = false
  vi.useRealTimers()
})

describe('fork native background timers', () => {
  it('schedules a one-shot on the native module and runs its handler when onTimer fires', () => {
    const handler = vi.fn()
    scheduleNativeTimer(handler, 1500)
    expect(alerts.scheduled).toHaveLength(1)
    expect(alerts.scheduled[0]?.delayMs).toBe(1500)
    expect(handler).not.toHaveBeenCalled()
    fire(alerts.scheduled[0]!.id)
    expect(handler).toHaveBeenCalledTimes(1)
    // One-shot: a repeated native signal does nothing.
    fire(alerts.scheduled[0]!.id)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('cancels a native timer so a late signal cannot run it', () => {
    const handler = vi.fn()
    const handle = scheduleNativeTimer(handler, 1000)
    const id = alerts.scheduled[0]!.id
    cancelNativeTimer(handle)
    expect(alerts.cancelled).toEqual([id])
    fire(id)
    expect(handler).not.toHaveBeenCalled()
  })

  it('re-arms a repeating timer before running the handler, and stops after cancel', () => {
    const handler = vi.fn()
    const handle = scheduleRepeatingTimer(handler, 250)
    fire(alerts.scheduled[0]!.id)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(alerts.scheduled).toHaveLength(2)
    expect(alerts.scheduled[1]?.delayMs).toBe(250)
    fire(alerts.scheduled[1]!.id)
    expect(handler).toHaveBeenCalledTimes(2)
    cancelRepeatingTimer(handle)
    expect(alerts.cancelled.length).toBe(1)
    fire(alerts.scheduled[1]!.id)
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('falls back to platform timers when the native module is absent or refuses the timer', () => {
    vi.useFakeTimers()
    const handler = vi.fn()
    alerts.failNext = true
    scheduleNativeTimer(handler, 400)
    vi.advanceTimersByTime(399)
    expect(handler).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
