/**
 * Fork build switches.
 *
 * When true this build never asks Google/Apple for a push token (see push-token.ts); agent alerts
 * arrive only as local notifications over the paired desktop's connection. The desktop link is
 * kept alive while Android backgrounds the app, and a foreground service keeps the process alive
 * so alerts still arrive when the phone is in a pocket.
 */
export const LOCAL_ALERT_FORK = true

/**
 * Fork build switch: on-screen microphone buttons and voice dictation are turned off. Tapping the
 * mic used to start local/on-device speech recognition, which this build does not use.
 */
export const DICTATION_ENABLED: boolean = false
