import AsyncStorage from '@react-native-async-storage/async-storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createInMemoryAsyncStorage } = await import('../../test-support/in-memory-async-storage')
  return { default: createInMemoryAsyncStorage() }
})

import {
  DEFAULT_NOTIFICATION_DELIVERY,
  loadNotificationDeliveryPreferences,
  notificationPreferencesFilter,
  saveNotificationDeliveryPreferences
} from './notification-delivery-preferences'

const KEY = 'orca:notificationDeliveryPreferences'

beforeEach(async () => {
  await AsyncStorage.removeItem(KEY)
})

// Fork build: local notifications never wait for the desktop to be away and never hide the
// workspace being viewed; older builds may have stored those two remote-push gates as true.
describe('fork notification delivery preferences', () => {
  it('defaults both remote-push gates off', () => {
    expect(DEFAULT_NOTIFICATION_DELIVERY).toEqual({
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: false,
      sound: true,
      suppressWhileViewing: false
    })
  })

  it('ignores stored gates that an older build saved as on', async () => {
    await AsyncStorage.setItem(
      KEY,
      JSON.stringify({
        onlyWhenDesktopAway: true,
        onlyWhenAgentNeedsInput: true,
        sound: false,
        suppressWhileViewing: true
      })
    )
    await expect(loadNotificationDeliveryPreferences()).resolves.toEqual({
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: true,
      sound: false,
      suppressWhileViewing: false
    })
  })

  it('falls back to defaults for missing or corrupt stored values', async () => {
    await expect(loadNotificationDeliveryPreferences()).resolves.toEqual(
      DEFAULT_NOTIFICATION_DELIVERY
    )
    await AsyncStorage.setItem(KEY, 'not json')
    await expect(loadNotificationDeliveryPreferences()).resolves.toEqual(
      DEFAULT_NOTIFICATION_DELIVERY
    )
  })

  it('round-trips the user choice while the two fork gates stay off', async () => {
    await saveNotificationDeliveryPreferences({
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: true,
      sound: false,
      suppressWhileViewing: false
    })
    expect(JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}')).toEqual({
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: true,
      sound: false,
      suppressWhileViewing: false
    })
    await expect(loadNotificationDeliveryPreferences()).resolves.toEqual({
      onlyWhenDesktopAway: false,
      onlyWhenAgentNeedsInput: true,
      sound: false,
      suppressWhileViewing: false
    })
  })

  it('builds the push filter from the loaded preferences', () => {
    expect(
      notificationPreferencesFilter({
        onlyWhenDesktopAway: false,
        onlyWhenAgentNeedsInput: true,
        sound: true,
        suppressWhileViewing: false
      })
    ).toEqual({ onlyWhenDesktopAway: false, onlyWhenAgentNeedsInput: true, sound: true })
  })
})
