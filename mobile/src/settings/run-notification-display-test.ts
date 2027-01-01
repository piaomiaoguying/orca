import * as Notifications from 'expo-notifications'
import type { Translate } from '../i18n/mobile-i18n'
import { loadNotificationDeliveryPreferences } from '../notifications/delivery-policy/notification-delivery-preferences'
import { getNotificationPermissionState } from '../notifications/delivery-policy/notification-permissions'
import {
  DESKTOP_NOTIFICATION_CHANNEL_ID,
  ensureDesktopNotificationChannel
} from '../notifications/foreground-delivery/desktop-notification-channel'
import { loadPushNotificationsEnabled } from '../storage/preferences'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { NotificationDisplayTestResult } from './notification-display-test-result'

const NOTHING: NotificationDisplayTestResult = { message: null, outdatedHostIds: [] }

/** Fork build: remote push is disabled, so the test always schedules a local notification. */
export async function runNotificationDisplayTest(args: {
  /** How many computers are paired, connected or not. */
  paired: number
  connected: readonly { readonly hostId: string; readonly client: RpcClient }[]
  signal: AbortSignal
  t: Translate
}): Promise<NotificationDisplayTestResult> {
  try {
    const refusal = await phoneRefusal(args.paired, args.connected.length, args.t)
    if (args.signal.aborted) {
      return NOTHING
    }
    if (refusal !== null) {
      return { message: refusal, outdatedHostIds: [] }
    }
    const shown = await showLocalTest(() => !args.signal.aborted, args.t)
    if (!shown || args.signal.aborted) {
      return NOTHING
    }
    return {
      message: args.t(
        'settings.notificationDisplayTest.liveFallbackScheduled',
        '{{reason}} Local test scheduled. Check for the notification. Alerts arrive while Orca is open and connected on both devices.',
        { reason: '' }
      ).trim(),
      outdatedHostIds: []
    }
  } catch (error) {
    if (args.signal.aborted) {
      return NOTHING
    }
    throw error
  }
}

async function phoneRefusal(
  paired: number,
  connected: number,
  t: Translate
): Promise<string | null> {
  if (!(await loadPushNotificationsEnabled())) {
    return t(
      'settings.notificationDisplayTest.disabled',
      'Notifications are turned off in Orca. Enable notifications and try again.'
    )
  }
  if (!(await getNotificationPermissionState()).granted) {
    return t(
      'settings.notificationDisplayTest.osDisabled',
      'Notifications are turned off in system settings. Allow notifications and try again.'
    )
  }
  if (paired === 0) {
    return t('settings.notificationDisplayTest.pairDesktop', 'Pair a computer and try again.')
  }
  return connected === 0
    ? t('settings.notificationDisplayTest.connectDesktop', 'Connect a computer and try again.')
    : null
}

async function showLocalTest(isCurrent: () => boolean, t: Translate): Promise<boolean> {
  const { sound } = await loadNotificationDeliveryPreferences()
  await ensureDesktopNotificationChannel()
  if (!isCurrent()) {
    return false
  }
  await Notifications.scheduleNotificationAsync({
    content: {
      title: t('settings.notificationDisplayTest.localTitle', 'Test notification'),
      body: t(
        'settings.notificationDisplayTest.localBody',
        'Local notification test from this phone.'
      ),
      sound: sound ? 'default' : false
    },
    trigger: { channelId: `${DESKTOP_NOTIFICATION_CHANNEL_ID}${sound ? '' : '-silent'}` }
  })
  return true
}
