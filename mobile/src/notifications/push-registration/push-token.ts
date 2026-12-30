import type {
  MobilePushApnsEnvironment,
  MobilePushPlatform
} from '../../../../src/shared/notifications/mobile-push-contract'

// Fork build: remote push (APNs/FCM) is disabled on this phone. No push token is ever requested
// from Google/Apple, so every alert uses the local notification path over the paired desktop’s
// connection. waitForPushFallback() resolves to 'no-token' immediately.

export type MobilePushToken = {
  readonly platform: MobilePushPlatform
  readonly token: string
  readonly apnsEnvironment?: MobilePushApnsEnvironment
}

export async function getDevicePushToken(): Promise<MobilePushToken | null> {
  return null
}

export function addPushTokenListener(_listener: (token: MobilePushToken) => void): () => void {
  return () => {}
}
