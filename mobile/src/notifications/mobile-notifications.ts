import * as z from 'zod'
import { requestNotificationCatchup } from './dismissal/push-dismissal-reconciliation'
import { dismissHostPushNotification } from './dismissal/push-socket-dismissal'
import type { DismissNotificationEvent } from './dismissal/desktop-notification-events'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { loadHostCatalog } from '../host-catalog/host-store'
import { deriveHostFingerprint } from './payload-identity/push-host-fingerprint'
import { presentForegroundPush } from './foreground-delivery/android-foreground-push'
import {
  DESKTOP_NOTIFICATION_CHANNEL_ID,
  ensureDesktopNotificationChannel
} from './foreground-delivery/desktop-notification-channel'
import { loadNotificationDeliveryPreferences } from './delivery-policy/notification-delivery-preferences'
import {
  allowsMobilePushDelivery,
  mobilePushAlertContent
} from '../../../src/shared/notifications/mobile-push-alert'
import { reservePhoneAlertCooldown } from '../../../src/shared/notifications/notification-burst-cooldown'
import type { MobileNotificationDispatchEvent } from '../../../src/shared/notifications/mobile-notification-events'
import {
  advanceLocalNotificationWatermark,
  loadLocalNotificationWatermark
} from './local-notification-watermark'

// Fork build: remote push is disabled on this phone (see push-token.ts), so alerts arrive only as
// local notifications from the desktop's notifications.subscribe stream. Alerts missed while the
// stream was down are replayed from the desktop's replay buffer on reconnect; anything older than
// this window is skipped as stale.
const MISSED_REPLAY_WINDOW_MS = 30 * 60_000
const MISSED_CATCHUP_TIMEOUT_MS = 5_000

type LocalAlertEvent = {
  type: 'notification'
  source: string
  title: string
  body: string
  desktopAllowed?: boolean | undefined
  desktopAway?: boolean | undefined
  emittedAt?: number | undefined
  worktreeId?: string | undefined
  paneKey?: string | undefined
  executionHost?: string | undefined
  notificationId?: string | undefined
  notificationSeq?: number | undefined
  notificationEpoch?: string | undefined
  agentState?: string | undefined
  attentionKey?: string | undefined
}

const replayNotificationSchema = z.looseObject({
  type: z.literal('notification'),
  notificationSeq: z.number().int().min(0),
  notificationEpoch: z.string().min(1),
  source: z.string(),
  title: z.string(),
  body: z.string(),
  desktopAllowed: z.boolean().optional(),
  desktopAway: z.boolean().optional(),
  emittedAt: z.number().optional(),
  worktreeId: z.string().optional(),
  paneKey: z.string().optional(),
  executionHost: z.string().optional(),
  notificationId: z.string().optional(),
  agentState: z.string().optional(),
  attentionKey: z.string().optional()
})

const replayDismissSchema = z.looseObject({
  type: z.literal('dismiss'),
  notificationSeq: z.number().int().min(0),
  notificationEpoch: z.string().min(1),
  notificationId: z.string().min(1),
  dismissedDelivery: z
    .looseObject({
      notificationId: z.string(),
      notificationEpoch: z.string(),
      notificationSeq: z.number().int().min(0)
    })
    .optional()
})

const replayResponseSchema = z.looseObject({
  epoch: z.string().min(1),
  notifications: z.array(z.unknown())
})

type ReplayEntry =
  | { readonly kind: 'notification'; readonly seq: number; readonly event: LocalAlertEvent }
  | { readonly kind: 'dismiss'; readonly seq: number; readonly event: DismissNotificationEvent }

function readReplayEntries(raw: readonly unknown[], into: ReplayEntry[]): number {
  let maxSeq = 0
  for (const item of raw) {
    const notification = replayNotificationSchema.safeParse(item)
    if (notification.success) {
      const data = notification.data
      into.push({
        kind: 'notification',
        seq: data.notificationSeq,
        event: {
          type: 'notification',
          source: data.source,
          title: data.title,
          body: data.body,
          desktopAllowed: data.desktopAllowed,
          desktopAway: data.desktopAway,
          emittedAt: data.emittedAt,
          worktreeId: data.worktreeId,
          paneKey: data.paneKey,
          executionHost: data.executionHost,
          notificationId: data.notificationId,
          notificationSeq: data.notificationSeq,
          notificationEpoch: data.notificationEpoch,
          agentState: data.agentState,
          attentionKey: data.attentionKey
        }
      })
      maxSeq = Math.max(maxSeq, data.notificationSeq)
      continue
    }
    const dismiss = replayDismissSchema.safeParse(item)
    if (dismiss.success) {
      into.push({
        kind: 'dismiss',
        seq: dismiss.data.notificationSeq,
        event: {
          type: 'dismiss',
          notificationId: dismiss.data.notificationId,
          notificationSeq: dismiss.data.notificationSeq,
          notificationEpoch: dismiss.data.notificationEpoch,
          ...(dismiss.data.dismissedDelivery
            ? { dismissedDelivery: dismiss.data.dismissedDelivery }
            : {})
        }
      })
      maxSeq = Math.max(maxSeq, dismiss.data.notificationSeq)
    }
  }
  return maxSeq
}

export function subscribeToDesktopNotifications(client: RpcClient, hostId: string): () => void {
  let disposed = false
  const pending = new AbortController()
  const recentNotifications = new Map<string, number>()
  // Live events already handled by this subscription, so the reconnect replay does not repeat them.
  const handled = new Set<string>()
  const seqKey = (epoch: string | undefined, seq: number | undefined): string | null =>
    typeof epoch === 'string' && epoch.length > 0 && typeof seq === 'number'
      ? `${epoch}:${seq}`
      : null

  // Resolves true when a notification was scheduled, false when this alert was filtered out.
  async function present(event: LocalAlertEvent): Promise<boolean> {
    const content = mobilePushAlertContent(event)
    if (!content) {
      return false
    }
    const preferences = await loadNotificationDeliveryPreferences()
    if (!allowsMobilePushDelivery(preferences, event)) {
      return false
    }
    const hosts = await loadHostCatalog()
    const host = hosts.find((entry) => entry.id === hostId)
    const hostFingerprint = host && deriveHostFingerprint(host.publicKeyB64)
    if (!hostFingerprint || disposed) {
      return false
    }
    if (
      event.emittedAt !== undefined &&
      !reservePhoneAlertCooldown(
        recentNotifications,
        event.attentionKey ?? event.worktreeId ?? 'global',
        event,
        event.emittedAt
      )
    ) {
      return false
    }
    const channelId = `${DESKTOP_NOTIFICATION_CHANNEL_ID}${preferences.sound ? '' : '-silent'}`
    await ensureDesktopNotificationChannel()
    if (disposed) {
      return false
    }
    await presentForegroundPush(
      JSON.stringify([hostFingerprint, content.notificationEpoch, content.notificationSeq]),
      {
        title: content.title,
        body: content.body,
        sound: preferences.sound ? 'default' : null,
        data: {
          kind: 'alert',
          hostFingerprint,
          notificationId: event.notificationId,
          notificationEpoch: content.notificationEpoch,
          notificationSeq: content.notificationSeq,
          worktreeId: event.worktreeId,
          paneKey: event.paneKey,
          executionHost: event.executionHost,
          source: content.source,
          ...(content.agentState ? { agentState: content.agentState } : {}),
          channelId
        }
      },
      () => !disposed,
      () => !disposed
    )
    return true
  }

  function isHandled(epoch: string, seq: number): boolean {
    return handled.has(`${epoch}:${seq}`)
  }

  function handleSeen(epoch: string | undefined, seq: number | undefined): void {
    const key = seqKey(epoch, seq)
    if (key) {
      if (handled.size >= 1024) {
        const oldest = handled.values().next().value
        if (oldest !== undefined) {
          handled.delete(oldest)
        }
      }
      handled.add(key)
    }
    if (typeof epoch === 'string' && epoch.length > 0 && typeof seq === 'number') {
      void advanceLocalNotificationWatermark(hostId, epoch, seq).catch(() => {})
    }
  }

  let catchupGeneration = 0
  async function catchUpMissed(generation: number): Promise<void> {
    const stale = (): boolean => disposed || generation !== catchupGeneration
    const watermark = await loadLocalNotificationWatermark(hostId)
    if (stale()) {
      return
    }
    const reply = await client.sendRequest(
      'notifications.getMissedSince',
      {
        lastSeenSeq: watermark?.seq ?? 0,
        ...(watermark ? { epoch: watermark.epoch } : {}),
        includeDesktopSuppressed: true
      },
      { timeoutMs: MISSED_CATCHUP_TIMEOUT_MS, failWhenDisconnected: true }
    )
    if (stale() || !reply || reply.ok !== true) {
      return
    }
    const parsed = replayResponseSchema.safeParse(reply.result)
    if (!parsed.success) {
      return
    }
    const epoch = parsed.data.epoch
    const entries: ReplayEntry[] = []
    const maxSeq = readReplayEntries(parsed.data.notifications, entries)
    // First contact with this desktop: start the watermark after what is already buffered instead
    // of replaying alerts from before this phone connected.
    if (!watermark) {
      await advanceLocalNotificationWatermark(hostId, epoch, maxSeq)
      return
    }
    entries.sort((left, right) => left.seq - right.seq)
    const now = Date.now()
    // Same epoch: anything at or below the stored watermark was already shown before the drop.
    const seenThrough = watermark.epoch === epoch ? watermark.seq : -1
    for (const entry of entries) {
      if (stale()) {
        return
      }
      if (entry.seq <= seenThrough || isHandled(epoch, entry.seq)) {
        continue
      }
      if (entry.kind === 'notification') {
        // Only recent alerts; older ones are stale.
        const emittedAt = entry.event.emittedAt
        if (emittedAt !== undefined && now - emittedAt <= MISSED_REPLAY_WINDOW_MS) {
          await present(entry.event)
        }
      } else {
        await dismissHostPushNotification(entry.event, hostId).catch(() => {})
      }
      if (stale()) {
        return
      }
      handleSeen(epoch, entry.seq)
    }
    if (stale()) {
      return
    }
    // A restarted desktop (new epoch) or skipped entries: settle the watermark at the newest
    // sequence this catch-up has seen, so the next reconnect asks only for newer alerts.
    await advanceLocalNotificationWatermark(hostId, epoch, maxSeq)
  }

  const params = { includeDesktopSuppressed: true }
  const unsubscribeStream = client.subscribe('notifications.subscribe', params, (data: unknown) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: notifications.subscribe emits the runtime's dispatch/dismiss union or transport control frames, with no transformation of notification fields.
    const event = data as
      | MobileNotificationDispatchEvent
      | DismissNotificationEvent
      | { type: 'ready' | 'end' | 'error' }
    // Transport detaches the listener on unsubscribe, so any callback still running precedes disposal.
    if (event.type === 'ready') {
      // Reconcile stale pushes, then replay recent alerts missed while the stream was down.
      // A reconnect before the previous catch-up finished supersedes it.
      const generation = ++catchupGeneration
      void requestNotificationCatchup(client, hostId, () => disposed).catch(() => {})
      void catchUpMissed(generation).catch(() => {})
      return
    }
    if (!disposed && event.type === 'dismiss') {
      handleSeen(event.notificationEpoch, event.notificationSeq)
      void dismissHostPushNotification(event, hostId).catch(() => {})
    }
    if (!disposed && event.type === 'notification') {
      void present(event)
        .then(() => {
          // A filtered-out alert is still handled; a failed one stays unhandled so catch-up retries it.
          handleSeen(event.notificationEpoch, event.notificationSeq)
        })
        .catch((error: unknown) => {
          console.warn('[push] Live notification presentation failed', error)
        })
    }
  })

  return () => {
    disposed = true
    catchupGeneration += 1
    pending.abort()
    unsubscribeStream()
  }
}
