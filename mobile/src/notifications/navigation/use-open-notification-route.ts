import { useCallback } from 'react'
import { useRouter, useNavigationContainerRef } from 'expo-router'
import { askHomeTab } from '../../navigation/home-tab-request'
import { HOST_GROUP_ROUTE, hostStackHostRoute } from '../../navigation/host-stack-navigation'
import { useOpenHostStackRoute } from '../../navigation/use-open-host-stack-route'
import {
  notificationCredentialRecoveryRoute,
  type NotificationNavigationTarget
} from './notification-routing'
import type { HostStackNavigationState } from '../../navigation/host-stack-navigation'

// Where Back from a tap's conversation lands: a bot room belongs to Bots, any other conversation to Threads.
const homeTabOf = (target: NotificationNavigationTarget): string =>
  target.sessionTarget?.name === HOST_GROUP_ROUTE ? 'bots' : 'agents'

// A state that has not rehydrated names no focused route; the last entry is the one shown.
const aboveHome = (state: HostStackNavigationState | undefined): number =>
  state === undefined ? 0 : Math.max(0, state.index ?? state.routes.length - 1)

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
      if (aboveHome(rootState()) === 0) {
        open(target)
        return
      }
      let opened = false
      let off: (() => void) | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (): void => {
        if (opened) {
          return
        }
        opened = true
        off?.()
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        open(target)
      }
      // A dismissal this navigator drops must not leave the tap unrouted.
      timer = setTimeout(settle, 1_500)
      off = container.addListener('state', () => {
        if (aboveHome(rootState()) === 0) {
          settle()
        }
      })
      router.dismissTo('/')
    },
    [container, open, router]
  )
}
