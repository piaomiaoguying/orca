import { useCallback } from 'react'
import { useRouter, useNavigationContainerRef } from 'expo-router'
import { askHomeTab } from '../../navigation/home-tab-request'
import { HOST_GROUP_ROUTE, hostStackHostRoute } from '../../navigation/host-stack-navigation'
import { useOpenHostStackRoute } from '../../navigation/use-open-host-stack-route'
import { connectionLogStore } from '../../diagnostics/connection/persisted-connection-log-store'
import { NATIVE_APP_LOG_ID } from '../../diagnostics/native-render-log'
import {
  notificationCredentialRecoveryRoute,
  type NotificationNavigationTarget
} from './notification-routing'
import type { HostStackNavigationState } from '../../navigation/host-stack-navigation'

// Where Back from a tap's conversation lands: a bot room belongs to Bots, any other conversation to Threads.
const homeTabOf = (target: NotificationNavigationTarget): string =>
  target.sessionTarget?.name === HOST_GROUP_ROUTE ? 'bots' : 'agents'

// Expo Router's own root navigator holds one internal slot; the app's stack — the level naming its
// Home anchor `index` — sits beneath it, reached through the focused route's state.
const appStack = (
  state: HostStackNavigationState | undefined
): HostStackNavigationState | undefined => {
  let current = state
  while (current) {
    if (current.routes.some((route) => route.name === 'index')) {
      return current
    }
    current = current.routes[current.index ?? current.routes.length - 1]?.state
  }
  return undefined
}

// A state that has not rehydrated names no focused route; the last entry is the one shown.
const aboveHome = (state: HostStackNavigationState | undefined): number => {
  const stack = appStack(state)
  return stack === undefined ? 0 : Math.max(0, stack.index ?? stack.routes.length - 1)
}

// A tap's stack, recorded where the app's own log shows it: a Back that lands wrong has to be read
// against the stack the tap left behind.
let tapTraces = 0
function traceTap(stage: string, state: HostStackNavigationState | undefined): void {
  const ts = Date.now()
  const stack = appStack(state)
  connectionLogStore.append(NATIVE_APP_LOG_ID, {
    id: `notification-tap-${ts}-${++tapTraces}`,
    ts,
    level: 'info',
    message: `notification tap ${stage}`,
    detail: JSON.stringify({
      index: stack?.index,
      routes: stack?.routes.map((route) => route.name)
    })
  })
}

export function useOpenNotificationRoute(): (target: NotificationNavigationTarget) => void {
  // `fromHome`: the conversation is opened over Home whatever the phone was on, so one Back returns there.
  const openHostStackRoute = useOpenHostStackRoute(true, false, true)
  const router = useRouter()
  const container = useNavigationContainerRef()

  const open = useCallback(
    (target: NotificationNavigationTarget): void => {
      if (target.sessionTarget) {
        openHostStackRoute(target.hostId, target.sessionTarget)
        return
      }
      router.push(hostStackHostRoute(target.hostId))
    },
    [openHostStackRoute, router]
  )

  return useCallback(
    (target) => {
      const recoveryRoute = notificationCredentialRecoveryRoute(target)
      if (recoveryRoute) {
        router.push(recoveryRoute)
        return
      }
      askHomeTab(homeTabOf(target))
      // The conversation has to be the only screen above Home for Back to return there in one press.
      // Whatever the phone was on is dismissed first and the open waits for that pop to commit: a
      // stack still naming the old screens would keep them beneath the conversation.
      const rootState = (): HostStackNavigationState | undefined =>
        container.isReady() ? container.getRootState() : undefined
      const record = (stage: string): void => traceTap(stage, rootState())
      record('tapped')
      if (aboveHome(rootState()) === 0) {
        record('opened-from-home')
        open(target)
        return
      }
      let opened = false
      let off: (() => void) | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (via: string): void => {
        if (opened) {
          return
        }
        opened = true
        off?.()
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        record(`opened-after-${via}`)
        open(target)
        // What the tap actually left behind, once the open has committed.
        const watch = container.addListener('state', () => {
          watch()
          record('settled')
        })
      }
      // A dismissal this navigator drops must not leave the tap unrouted.
      timer = setTimeout(() => settle('deadline'), 1_500)
      off = container.addListener('state', () => {
        if (aboveHome(rootState()) === 0) {
          settle('dismissed')
        }
      })
      router.dismissTo('/')
    },
    [container, open, router]
  )
}
