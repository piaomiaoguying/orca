import { useCallback } from 'react'
import { useRouter, useNavigationContainerRef } from 'expo-router'
import { askHomeTab } from '../../navigation/home-tab-request'
import { HOST_GROUP_ROUTE, hostStackHostRoute } from '../../navigation/host-stack-navigation'
import { useOpenHostStackRoute } from '../../navigation/use-open-host-stack-route'
import {
  notificationCredentialRecoveryRoute,
  type NotificationNavigationTarget
} from './notification-routing'

// Where Back from a tap's conversation lands: a bot room belongs to Bots, any other conversation to Threads.
const homeTabOf = (target: NotificationNavigationTarget): string =>
  target.sessionTarget?.name === HOST_GROUP_ROUTE ? 'bots' : 'agents'

export function useOpenNotificationRoute(): (target: NotificationNavigationTarget) => void {
  // `fromHome`: the conversation is opened over Home whatever the phone was on, so one Back returns there.
  const openHostStackRoute = useOpenHostStackRoute(true, false, true)
  const router = useRouter()
  const container = useNavigationContainerRef()

  return useCallback(
    (target) => {
      const recoveryRoute = notificationCredentialRecoveryRoute(target)
      if (recoveryRoute) {
        router.push(recoveryRoute)
        return
      }
      askHomeTab(homeTabOf(target))
      // Everything above Home goes first; the open below is queued behind it, so the conversation
      // ends up the only screen over Home.
      const state = container.isReady() ? container.getRootState() : undefined
      if (state !== undefined && (state.index ?? 0) !== 0) {
        router.dismissTo('/')
      }
      if (target.sessionTarget) {
        openHostStackRoute(target.hostId, target.sessionTarget)
        return
      }
      router.push(hostStackHostRoute(target.hostId))
    },
    [container, openHostStackRoute, router]
  )
}
