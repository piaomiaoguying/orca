import { describe, expect, it, vi } from 'vitest'

vi.mock('lucide-react-native', () => {
  const icon = 'Icon'
  return {
    Bell: icon,
    Globe: icon,
    Info: icon,
    LifeBuoy: icon,
    MessageSquare: icon,
    MonitorSmartphone: icon,
    Shield: icon,
    SunMoon: icon,
    Terminal: icon,
    Wrench: icon
  }
})

import { mobileSettingsMenuGroups } from './mobile-settings-menu-items'

const t = (_key: string, fallback: string) => fallback

function menu(push: (route: string) => void = () => {}) {
  return mobileSettingsMenuGroups({ push, openExternal: () => {}, t }).flat()
}

// Fork build: voice dictation is turned off, so Settings has no Voice entry and no path to a
// speech download screen.
describe('fork Settings menu', () => {
  it('has no Voice entry', () => {
    const items = menu()
    expect(items.some((item) => item.id === 'voice')).toBe(false)
    expect(items.some((item) => /voice/i.test(item.label))).toBe(false)
  })

  it('routes no entry to the removed voice-settings screen', () => {
    const pushed: string[] = []
    for (const item of menu((route) => pushed.push(route))) {
      item.onPress()
    }
    expect(pushed).not.toContain('/voice-settings')
    expect(pushed).toContain('/notifications')
  })

  it('keeps the remaining destinations', () => {
    const ids = menu().map((item) => item.id)
    for (const id of ['hosts', 'appearance', 'notifications', 'terminal', 'about']) {
      expect(ids, id).toContain(id)
    }
  })
})
