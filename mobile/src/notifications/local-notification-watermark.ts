import AsyncStorage from '@react-native-async-storage/async-storage'

// Last notification sequence this phone has shown for each host (per desktop counter epoch).
// Used by the local-notification catch-up to replay alerts missed while the stream was down.
export type LocalNotificationWatermark = { readonly epoch: string; readonly seq: number }

const STORAGE_KEY = 'orca:forkLocalNotificationWatermarks:v1'

let cache: Map<string, LocalNotificationWatermark> | null = null
let loading: Promise<Map<string, LocalNotificationWatermark>> | null = null
let writes: Promise<void> = Promise.resolve()

function parse(raw: string | null): Map<string, LocalNotificationWatermark> {
  const map = new Map<string, LocalNotificationWatermark>()
  if (!raw) {
    return map
  }
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    for (const [hostId, entry] of Object.entries(value)) {
      if (!entry || typeof entry !== 'object') {
        continue
      }
      const { epoch, seq } = entry as { epoch?: unknown; seq?: unknown }
      if (
        typeof epoch === 'string' &&
        epoch.length > 0 &&
        typeof seq === 'number' &&
        Number.isSafeInteger(seq) &&
        seq >= 0
      ) {
        map.set(hostId, { epoch, seq })
      }
    }
  } catch {
    // A corrupt map behaves like no watermark yet.
  }
  return map
}

async function entries(): Promise<Map<string, LocalNotificationWatermark>> {
  if (cache) {
    return cache
  }
  if (!loading) {
    loading = AsyncStorage.getItem(STORAGE_KEY).then(
      (raw) => {
        if (!cache) {
          cache = parse(raw)
        }
        return cache
      },
      () => {
        if (!cache) {
          cache = new Map()
        }
        return cache
      }
    )
  }
  return loading
}

export async function loadLocalNotificationWatermark(
  hostId: string
): Promise<LocalNotificationWatermark | null> {
  // Read after queued advances land, so a reconnect catch-up never sees a stale position.
  await writes
  return (await entries()).get(hostId) ?? null
}

function applyWatched(
  map: Map<string, LocalNotificationWatermark>,
  hostId: string,
  epoch: string,
  seq: number
): void {
  const previous = map.get(hostId)
  map.set(
    hostId,
    previous && previous.epoch === epoch
      ? { epoch, seq: Math.max(previous.seq, seq) }
      : { epoch, seq }
  )
}

/** Moves the watermark forward; a new desktop epoch replaces the old one outright. */
export function advanceLocalNotificationWatermark(
  hostId: string,
  epoch: string,
  seq: number
): Promise<void> {
  if (!epoch || !Number.isSafeInteger(seq) || seq < 0) {
    return Promise.resolve()
  }
  const run = writes.then(async () => {
    const map = await entries()
    applyWatched(map, hostId, epoch, seq)
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(map))).catch(
      () => {}
    )
  })
  writes = run.catch(() => {})
  return run
}
