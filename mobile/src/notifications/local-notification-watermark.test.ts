import AsyncStorage from '@react-native-async-storage/async-storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalNotificationWatermark } from './local-notification-watermark'

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createInMemoryAsyncStorage } = await import('../test-support/in-memory-async-storage')
  return { default: createInMemoryAsyncStorage() }
})

const KEY = 'orca:forkLocalNotificationWatermarks:v1'

// The module keeps its map and write chain for the length of one import; each test gets a fresh one.
async function freshModule() {
  vi.resetModules()
  return import('./local-notification-watermark')
}

beforeEach(async () => {
  await AsyncStorage.removeItem(KEY)
})

describe('fork local notification watermarks', () => {
  it('has no watermark before the first alert, even when storage held a corrupt map', async () => {
    await AsyncStorage.setItem(KEY, '{not json')
    const { loadLocalNotificationWatermark } = await freshModule()
    await expect(loadLocalNotificationWatermark('host-1')).resolves.toBeNull()

    await AsyncStorage.setItem(
      KEY,
      JSON.stringify({ 'host-1': { epoch: '', seq: -1 }, 'host-2': { epoch: 'e', seq: 1.5 } })
    )
    const invalid = await freshModule()
    await expect(invalid.loadLocalNotificationWatermark('host-1')).resolves.toBeNull()
    await expect(invalid.loadLocalNotificationWatermark('host-2')).resolves.toBeNull()
  })

  it('advances a host watermark and persists it for the next launch', async () => {
    const { advanceLocalNotificationWatermark, loadLocalNotificationWatermark } = await freshModule()
    await advanceLocalNotificationWatermark('host-1', 'epoch-a', 4)

    const stored = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') as Record<
      string,
      LocalNotificationWatermark
    >
    expect(stored['host-1']).toEqual({ epoch: 'epoch-a', seq: 4 })

    const relaunched = await freshModule()
    await expect(relaunched.loadLocalNotificationWatermark('host-1')).resolves.toEqual({
      epoch: 'epoch-a',
      seq: 4
    })
    await expect(relaunched.loadLocalNotificationWatermark('host-2')).resolves.toBeNull()
  })

  it('never moves a host backwards and replaces it when the desktop epoch changes', async () => {
    const { advanceLocalNotificationWatermark, loadLocalNotificationWatermark } = await freshModule()
    await advanceLocalNotificationWatermark('host-1', 'epoch-a', 9)
    await advanceLocalNotificationWatermark('host-1', 'epoch-a', 3)
    await expect(loadLocalNotificationWatermark('host-1')).resolves.toEqual({
      epoch: 'epoch-a',
      seq: 9
    })

    await advanceLocalNotificationWatermark('host-1', 'epoch-b', 1)
    await expect(loadLocalNotificationWatermark('host-1')).resolves.toEqual({
      epoch: 'epoch-b',
      seq: 1
    })
  })

  it('ignores invalid advances instead of persisting them', async () => {
    const { advanceLocalNotificationWatermark, loadLocalNotificationWatermark } = await freshModule()
    await advanceLocalNotificationWatermark('host-1', '', 5)
    await advanceLocalNotificationWatermark('host-1', 'epoch-a', -1)
    await advanceLocalNotificationWatermark('host-1', 'epoch-a', 1.25)
    await expect(loadLocalNotificationWatermark('host-1')).resolves.toBeNull()
    await expect(AsyncStorage.getItem(KEY)).resolves.toBeNull()
  })

  it('resolves a read after queued advances land instead of returning a stale position', async () => {
    const { advanceLocalNotificationWatermark, loadLocalNotificationWatermark } = await freshModule()
    void advanceLocalNotificationWatermark('host-1', 'epoch-a', 1)
    void advanceLocalNotificationWatermark('host-1', 'epoch-a', 2)
    await expect(loadLocalNotificationWatermark('host-1')).resolves.toEqual({
      epoch: 'epoch-a',
      seq: 2
    })
  })
})
