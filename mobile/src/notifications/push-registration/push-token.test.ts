import { describe, expect, it } from 'vitest'
import { addPushTokenListener, getDevicePushToken } from './push-token'

// Fork build: no push token is ever requested from Google/Apple, so no remote push is registered.
describe('fork push token', () => {
  it('never returns a device push token', async () => {
    await expect(getDevicePushToken()).resolves.toBeNull()
  })

  it('registers no token listener', () => {
    const seen: unknown[] = []
    const stop = addPushTokenListener((token) => seen.push(token))
    expect(typeof stop).toBe('function')
    expect(() => stop()).not.toThrow()
    expect(seen).toEqual([])
  })
})
