import { describe, expect, it, vi } from 'vitest'

const speech = vi.hoisted(() => ({
  read: vi.fn<() => Promise<string>>(async () => 'ready'),
  download: vi.fn<() => Promise<boolean>>(async () => true),
  loadPreference: vi.fn<() => Promise<string>>(async () => 'automatic'),
  savePreference: vi.fn<() => Promise<void>>(async () => {})
}))

vi.mock('../../settings/phone-speech', () => ({
  readPhoneSpeech: speech.read,
  downloadPhoneSpeech: speech.download,
  loadSpeechPreference: speech.loadPreference,
  saveSpeechPreference: speech.savePreference
}))
// The act resolves the phone's locale through expo-localization at import time; the Node test
// environment has no Expo runtime globals.
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US' }] }))

import { serveSpeechAct } from './serve-speech-act'

// Fork build: on-device speech is off, so the Voice screen never queries the recognizer, downloads
// a model, or changes the speech preference; only phone-speech answers as unsupported.
describe('fork app-page speech actions', () => {
  it('reports phone speech as unsupported without touching the recognizer', async () => {
    await expect(serveSpeechAct({ action: 'phone-speech', locale: 'zh-CN' })).resolves.toEqual({
      done: true,
      value: { status: 'unsupported', downloaded: null }
    })
    expect(speech.read).not.toHaveBeenCalled()
  })

  it('turns away model downloads and preference writes', async () => {
    await expect(
      serveSpeechAct({ action: 'phone-speech-download', locale: 'zh-CN' })
    ).resolves.toEqual({ done: false })
    await expect(
      serveSpeechAct({ action: 'speech-preference', value: 'phone' })
    ).resolves.toEqual({ done: false })
    expect(speech.download).not.toHaveBeenCalled()
    expect(speech.savePreference).not.toHaveBeenCalled()
    expect(speech.loadPreference).not.toHaveBeenCalled()
  })
})
