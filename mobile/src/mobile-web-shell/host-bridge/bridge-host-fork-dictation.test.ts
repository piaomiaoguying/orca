import { describe, expect, it, vi } from 'vitest'

vi.mock('../../host-credentials/pairing-keychain', () => ({
  readPairingKeychainItem: async () => null,
  writePairingKeychainItem: async () => {},
  deletePairingKeychainItem: async () => {}
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {} }
}))
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))

import { createBridgeHost } from './bridge-host'
import {
  bridgeId,
  clientFrame,
  createFakeRpcClient,
  flushBridge,
  rpcSuccess
} from '../test-support/bridge-host-test-fakes'

// Fork build: the session page's mic is driven by speech.models.list. Answering it with dictation
// off (enabled:false plus a selected model) hides the page's mic; every other speech.* call is
// refused and never reaches the desktop.

function makeHost(client: ReturnType<typeof createFakeRpcClient>) {
  const posted: Record<string, unknown>[] = []
  const host = createBridgeHost({
    client,
    post: async (json) => {
      posted.push(JSON.parse(json) as Record<string, unknown>)
    },
    buildId: 'build-1',
    sessionId: 'session-1',
    route: { pathname: '/h/host-1/session/wt-1', params: { hostId: 'host-1', worktreeId: 'wt-1' } },
    pageRoutes: ['/h/[hostId]/session/[worktreeId]'],
    routeGrants: [],
    sessionEstablished: true,
    host: { id: 'host-1', name: 'Host 1', endpoint: 'ws://127.0.0.1:4100', lastConnected: 0 },
    readClientIdentity: () => null,
    readStorage: () => ({ storage: {}, storageOversize: [] }),
    onStorageWrite: () => {},
    onNavigate: () => {},
    serveNativeVerb: () => Promise.reject(new Error('unused')),
    onExternalLink: () => {},
    onHaptic: () => {},
    onNavigateBack: () => 'popped',
    onPageFault: () => {},
    onPageReady: () => {},
    onPagePainted: () => {},
    onPageBackClaim: () => {},
    onPageLocation: () => {},
    onRouteParamClear: () => {},
    onRouteRefused: () => {}
  })
  return { host, posted }
}

function replyFor(posted: readonly Record<string, unknown>[], id: string) {
  const frame = posted.find((entry) => entry.type === 'reply' && entry.id === id)
  return frame ? (frame.payload as Record<string, unknown>) : null
}

describe('fork bridge hides host-page voice dictation', () => {
  it('answers speech.models.list with dictation disabled and a selected model, without asking the desktop', async () => {
    const client = createFakeRpcClient()
    const { host, posted } = makeHost(client)
    try {
      host.receive(clientFrame({ type: 'ready' }))
      const id = bridgeId(1)
      host.receive(clientFrame({ type: 'request', id, method: 'speech.models.list' }))
      await flushBridge()

      expect(client.requests).toHaveLength(0)
      expect(replyFor(posted, id)).toMatchObject({
        id,
        ok: true,
        result: {
          enabled: false,
          selectedModelId: 'fork-dictation-off',
          dictationMode: 'toggle',
          models: []
        }
      })
    } finally {
      host.dispose()
    }
  })

  it('refuses every other speech.* request and never forwards it', async () => {
    const client = createFakeRpcClient()
    const { host, posted } = makeHost(client)
    try {
      host.receive(clientFrame({ type: 'ready' }))
      const methods = ['speech.transcribe', 'speech.start', 'speech.settings.update']
      methods.forEach((method, index) => {
        host.receive(clientFrame({ type: 'request', id: bridgeId(index + 1), method }))
      })
      await flushBridge()

      expect(client.requests).toHaveLength(0)
      methods.forEach((_, index) => {
        const id = bridgeId(index + 1)
        expect(replyFor(posted, id)).toMatchObject({
          id,
          ok: false,
          error: { code: 'voice_dictation_disabled' }
        })
      })
    } finally {
      host.dispose()
    }
  })

  it('still forwards ordinary desktop requests unchanged', async () => {
    const client = createFakeRpcClient()
    const { host, posted } = makeHost(client)
    try {
      host.receive(clientFrame({ type: 'ready' }))
      const id = bridgeId(1)
      host.receive(
        clientFrame({
          type: 'request',
          id,
          method: 'session.tabs.list',
          params: { worktreeId: 'wt-1' }
        })
      )
      expect(client.requests).toHaveLength(1)
      expect(client.requests[0]?.method).toBe('session.tabs.list')
      client.requests[0]?.resolve(rpcSuccess(id, { tabs: [] }))
      await flushBridge()
      expect(replyFor(posted, id)).toMatchObject({ id, ok: true })
    } finally {
      host.dispose()
    }
  })
})
