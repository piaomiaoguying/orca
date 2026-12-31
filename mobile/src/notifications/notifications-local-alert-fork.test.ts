import { beforeEach, describe, expect, it, vi } from 'vitest'

// Fork build: desktop alerts are presented directly as local notifications from the
// notifications.subscribe stream (no FCM/APNs token, no gateway), and alerts missed while the
// stream was down are replayed once on reconnect from notifications.getMissedSince.

const pushed = vi.hoisted(() => ({
  presented: [] as { id: string; title: string; body: string; data: Record<string, unknown> }[],
  presentFails: false
}))
// One storage across vi.resetModules(), so a test can seed it before the subject module loads.
const storage = vi.hoisted(() => new Map<string, string>())

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => void storage.delete(key)
  }
}))
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'android' }
}))
vi.mock('./foreground-delivery/android-foreground-push', () => ({
  presentForegroundPush: vi.fn(
    async (
      identifier: string,
      content: { title: string; body: string; data: Record<string, unknown> }
    ) => {
      if (pushed.presentFails) {
        throw new Error('notification service unavailable')
      }
      pushed.presented.push({
        id: identifier,
        title: content.title,
        body: content.body,
        data: content.data
      })
    }
  )
}))
vi.mock('./foreground-delivery/desktop-notification-channel', () => ({
  DESKTOP_NOTIFICATION_CHANNEL_ID: 'orca-desktop',
  ensureDesktopNotificationChannel: async () => {}
}))
vi.mock('../host-catalog/host-store', () => ({
  loadHostCatalog: async () => [
    {
      id: 'host-1',
      name: 'Host 1',
      publicKeyB64: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8='
    }
  ]
}))
vi.mock('./dismissal/push-dismissal-reconciliation', () => ({
  requestNotificationCatchup: async () => {}
}))
vi.mock('./dismissal/push-socket-dismissal', () => ({
  dismissHostPushNotification: async () => {}
}))
vi.mock('./payload-identity/push-host-fingerprint', () => ({
  deriveHostFingerprint: (key: string) => (key ? 'fingerprint-1' : null)
}))

const WATERMARK_KEY = 'orca:forkLocalNotificationWatermarks:v1'
const PREFERENCES_KEY = 'orca:notificationDeliveryPreferences'

async function loadSubject() {
  vi.resetModules()
  const module = await import('./mobile-notifications')
  return module.subscribeToDesktopNotifications
}

type Stream = { emit: (data: unknown) => void }

function fakeClient(getMissedSince: (params: unknown) => unknown = () => ({})) {
  const streams: Stream[] = []
  const requests: { method: string; params: unknown }[] = []
  const client = {
    subscribe: (_method: string, _params: unknown, onData: (data: unknown) => void) => {
      const stream = { emit: onData }
      streams.push(stream)
      return () => {
        const at = streams.indexOf(stream)
        if (at >= 0) {
          streams.splice(at, 1)
        }
      }
    },
    sendRequest: async (method: string, params: unknown) => {
      requests.push({ method, params })
      if (method === 'notifications.getMissedSince') {
        return { id: '1', ok: true, result: getMissedSince(params) }
      }
      return { id: '1', ok: true, result: {} }
    }
  }
  return { client: client as never, streams, requests }
}

const alert = (overrides: Record<string, unknown> = {}) => ({
  type: 'notification',
  source: 'agent-task-complete',
  title: 'Agent finished',
  body: 'The task is done.',
  agentState: 'done',
  notificationId: 'n-1',
  notificationEpoch: 'epoch-a',
  notificationSeq: 1,
  emittedAt: Date.now(),
  worktreeId: 'wt-1',
  attentionKey: 'attn-1',
  ...overrides
})

async function flush() {
  for (let turn = 0; turn < 50; turn++) {
    await Promise.resolve()
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let turn = 0; turn < 50; turn++) {
    await Promise.resolve()
  }
}

const storedWatermarks = () =>
  JSON.parse(storage.get(WATERMARK_KEY) ?? '{}') as Record<string, { epoch: string; seq: number }>

beforeEach(() => {
  pushed.presented.length = 0
  pushed.presentFails = false
  storage.clear()
})

describe('fork local notifications', () => {
  it('presents a live desktop alert as a local notification and advances the watermark', async () => {
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams } = fakeClient()
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit(alert({ notificationSeq: 4, attentionKey: 'a1' }))
      await flush()

      expect(pushed.presented).toHaveLength(1)
      expect(pushed.presented[0]).toMatchObject({
        title: 'Agent finished',
        body: 'The task is done.',
        data: {
          kind: 'alert',
          hostFingerprint: 'fingerprint-1',
          notificationEpoch: 'epoch-a',
          notificationSeq: 4,
          source: 'agent-task-complete'
        }
      })
      expect(storedWatermarks()['host-1']).toEqual({ epoch: 'epoch-a', seq: 4 })
    } finally {
      stop()
    }
  })

  it('drops a finished-agent alert when only needs-input alerts are wanted', async () => {
    storage.set(PREFERENCES_KEY, JSON.stringify({ onlyWhenAgentNeedsInput: true, sound: true }))
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams } = fakeClient()
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit(alert({ notificationSeq: 1, attentionKey: 'a1', agentState: 'done' }))
      await flush()
      streams[0]!.emit(
        alert({
          notificationSeq: 2,
          attentionKey: 'a2',
          agentState: 'needs-input',
          notificationId: 'n-2'
        })
      )
      await flush()

      expect(pushed.presented).toHaveLength(1)
      expect(pushed.presented[0]?.data.notificationSeq).toBe(2)
    } finally {
      stop()
    }
  })

  it('replays recent missed alerts once on reconnect, skips stale ones and already-seen ones', async () => {
    storage.set(WATERMARK_KEY, JSON.stringify({ 'host-1': { epoch: 'epoch-a', seq: 2 } }))
    const now = Date.now()
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams, requests } = fakeClient(() => ({
      epoch: 'epoch-a',
      notifications: [
        // Already handled live before the stream dropped: must not repeat.
        alert({ notificationSeq: 2, attentionKey: 'seen', emittedAt: now - 60_000 }),
        // Recent missed alert: replayed.
        alert({ notificationSeq: 3, attentionKey: 'missed', emittedAt: now - 60_000 }),
        // Too old to be worth a notification now.
        alert({
          notificationSeq: 4,
          attentionKey: 'stale',
          emittedAt: now - 31 * 60_000,
          notificationId: 'n-4'
        })
      ]
    }))
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit({ type: 'ready' })
      await flush()

      expect(requests[0]).toEqual({
        method: 'notifications.getMissedSince',
        params: { lastSeenSeq: 2, epoch: 'epoch-a', includeDesktopSuppressed: true }
      })
      expect(pushed.presented.map((entry) => entry.data.notificationSeq)).toEqual([3])
      expect(storedWatermarks()['host-1']).toEqual({ epoch: 'epoch-a', seq: 4 })
    } finally {
      stop()
    }
  })

  it('starts the watermark at the replay buffer end on first contact instead of replaying old alerts', async () => {
    const now = Date.now()
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams } = fakeClient(() => ({
      epoch: 'epoch-a',
      notifications: [alert({ notificationSeq: 7, attentionKey: 'old', emittedAt: now - 1_000 })]
    }))
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit({ type: 'ready' })
      await flush()

      expect(pushed.presented).toHaveLength(0)
      expect(storedWatermarks()['host-1']).toEqual({ epoch: 'epoch-a', seq: 7 })
    } finally {
      stop()
    }
  })

  it('does not advance the watermark when a live alert fails to present, so catch-up retries it', async () => {
    storage.set(WATERMARK_KEY, JSON.stringify({ 'host-1': { epoch: 'epoch-a', seq: 4 } }))
    const now = Date.now()
    const subscribeToDesktopNotifications = await loadSubject()
    let replay: unknown[] = []
    const { client, streams } = fakeClient(() => ({ epoch: 'epoch-a', notifications: replay }))
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      pushed.presentFails = true
      streams[0]!.emit(alert({ notificationSeq: 5, attentionKey: 'a5' }))
      await flush()
      expect(pushed.presented).toHaveLength(0)
      expect(storedWatermarks()['host-1']).toEqual({ epoch: 'epoch-a', seq: 4 })

      // Reconnect: the same alert comes back in the replay and is presented now.
      pushed.presentFails = false
      replay = [alert({ notificationSeq: 5, attentionKey: 'a5', emittedAt: now - 10_000 })]
      streams[0]!.emit({ type: 'ready' })
      await flush()
      expect(pushed.presented.map((entry) => entry.data.notificationSeq)).toEqual([5])
    } finally {
      stop()
    }
  })

  it('does not replay alerts at or below the stored watermark when the desktop sends them anyway', async () => {
    storage.set(WATERMARK_KEY, JSON.stringify({ 'host-1': { epoch: 'epoch-a', seq: 3 } }))
    const now = Date.now()
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams } = fakeClient(() => ({
      epoch: 'epoch-a',
      notifications: [
        alert({ notificationSeq: 2, attentionKey: 'old-2', emittedAt: now - 1_000 }),
        alert({ notificationSeq: 3, attentionKey: 'old-3', emittedAt: now - 1_000 }),
        alert({ notificationSeq: 4, attentionKey: 'new-4', emittedAt: now - 1_000 })
      ]
    }))
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit({ type: 'ready' })
      await flush()
      expect(pushed.presented.map((entry) => entry.data.notificationSeq)).toEqual([4])
    } finally {
      stop()
    }
  })

  it('replays everything after a desktop restart under a new epoch', async () => {
    storage.set(WATERMARK_KEY, JSON.stringify({ 'host-1': { epoch: 'epoch-a', seq: 9 } }))
    const now = Date.now()
    const subscribeToDesktopNotifications = await loadSubject()
    const { client, streams } = fakeClient(() => ({
      epoch: 'epoch-b',
      notifications: [alert({ notificationSeq: 1, attentionKey: 'b1', emittedAt: now - 1_000 })]
    }))
    const stop = subscribeToDesktopNotifications(client, 'host-1')
    try {
      streams[0]!.emit({ type: 'ready' })
      await flush()
      expect(pushed.presented.map((entry) => entry.data.notificationSeq)).toEqual([1])
      expect(storedWatermarks()['host-1']).toEqual({ epoch: 'epoch-b', seq: 1 })
    } finally {
      stop()
    }
  })
})
