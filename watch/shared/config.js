// Your server. The API key must match API_KEY set on the server (Dokploy env).
// Shown on Tests → Server test next to the phone side's version, to spot a stale install.
export const APP_VERSION = '0.6.6'

export const SERVER = 'https://maps.adityax.in'

// Turn-cue vibration. Off for now: the left/right patterns were hard to tell apart.
export const HAPTICS = false
export { API_KEY } from './secrets'

// Test trip used by the Server page: SRM main gate -> Guduvanchery bus stand
// (approximate points; the router snaps them to the nearest road).
export const TEST_FROM = { lat: 12.8231, lon: 80.0444 }
export const TEST_TO = { lat: 12.8454, lon: 80.0611 }

export const COLORS = {
  bg: 0x000000,
  text: 0xffffff,
  dim: 0x9aa0a6,
  accent: 0x00c2ff,
  ok: 0x34c759,
  warn: 0xffb020,
  bad: 0xff453a,
  button: 0x1f2937,
  buttonPress: 0x374151,
}
