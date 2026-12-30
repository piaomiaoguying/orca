import type { MobilePushFilter } from '../../../../src/shared/notifications/mobile-push-contract'
import { createStoredSetting } from '../../storage/create-stored-setting'

export type NotificationDeliveryPreferences = {
  onlyWhenDesktopAway: boolean
  onlyWhenAgentNeedsInput: boolean
  sound: boolean
  suppressWhileViewing: boolean
}

// Fork build: alerts are local notifications over the paired desktop’s connection, so they never
// wait for the desktop to be away and never hide the workspace being viewed. Both flags stay off
// regardless of what an older build stored.
export const DEFAULT_NOTIFICATION_DELIVERY: NotificationDeliveryPreferences = {
  onlyWhenDesktopAway: false,
  onlyWhenAgentNeedsInput: false,
  sound: true,
  suppressWhileViewing: false
}

function decodeNotificationDelivery(raw: string | null): NotificationDeliveryPreferences {
  const result = { ...DEFAULT_NOTIFICATION_DELIVERY }
  if (!raw) {
    return result
  }
  let stored: Record<string, unknown>
  try {
    stored = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return result
  }
  if (!stored || typeof stored !== 'object') {
    return result
  }
  const needsInput = stored.onlyWhenAgentNeedsInput
  if (typeof needsInput === 'boolean') {
    result.onlyWhenAgentNeedsInput = needsInput
  }
  const sound = stored.sound
  if (typeof sound === 'boolean') {
    result.sound = sound
  }
  return result
}

export const {
  load: loadNotificationDeliveryPreferences,
  save: saveNotificationDeliveryPreferences
} = createStoredSetting<NotificationDeliveryPreferences>({
  key: 'orca:notificationDeliveryPreferences',
  decode: decodeNotificationDelivery,
  encode: JSON.stringify
})

export function notificationPreferencesFilter(
  value: NotificationDeliveryPreferences
): MobilePushFilter {
  return {
    onlyWhenDesktopAway: value.onlyWhenDesktopAway,
    onlyWhenAgentNeedsInput: value.onlyWhenAgentNeedsInput,
    sound: value.sound
  }
}
