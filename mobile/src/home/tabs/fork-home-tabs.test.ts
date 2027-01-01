import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value }
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {} }
}))
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))

import { HOME_DESTINATIONS, decodeHomeTabOrder, isDefaultHomeTabOrder } from './home-tab-order'
import { HOME_TABS } from './home-tabs'

// Fork build: the Home Usage destination and its tab are gone; older saved orders that still
// name it must decode to the remaining destinations only.
describe('fork Home tabs', () => {
  it('offers no Usage destination in the default order or the Home tab list', () => {
    expect(HOME_DESTINATIONS).toEqual([
      'bots',
      'agents',
      'workspaces',
      'activity',
      'automations',
      'tasks',
      'artifacts'
    ])
    expect(HOME_TABS).toEqual(['feed', 'bots', 'agents', 'workspaces', 'automations', 'activity'])
    expect(HOME_TABS).not.toContain('usage')
    expect(isDefaultHomeTabOrder(HOME_DESTINATIONS)).toBe(true)
  })

  it('drops a saved usage slot and keeps the rest of the saved order', () => {
    const saved = JSON.stringify(['usage', 'tasks', 'agents', 'unknown'])
    const decoded = decodeHomeTabOrder(saved)
    expect(decoded).not.toContain('usage')
    expect(decoded.slice(0, 2)).toEqual(['tasks', 'agents'])
    expect(new Set(decoded)).toEqual(new Set(HOME_DESTINATIONS))
  })

  it('falls back to the default order for corrupt storage', () => {
    expect(decodeHomeTabOrder('not json')).toEqual(HOME_DESTINATIONS)
    expect(decodeHomeTabOrder(null)).toEqual(HOME_DESTINATIONS)
  })
})
