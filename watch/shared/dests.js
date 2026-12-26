import { LocalStorage } from '@zos/storage'

// Small persistent lists on the watch: recent destinations, the last copy of
// places shared from the phone (so they show offline), and the last GPS fix
// (to bias search results towards where you are).
const store = new LocalStorage()

function readJSON(key, fallback) {
  try {
    const v = store.getItem(key, '')
    return v ? JSON.parse(v) : fallback
  } catch (e) {
    return fallback
  }
}
const writeJSON = (key, value) => store.setItem(key, JSON.stringify(value))

const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4

export function getRecent() {
  return readJSON('recent_dest', [])
}

export function addRecent(dest) {
  const d = { name: dest.name, lat: dest.lat, lon: dest.lon }
  writeJSON('recent_dest', [d, ...getRecent().filter((r) => !same(r, d))].slice(0, 6))
}

export function getSharedCache() {
  return readJSON('shared_cache', { pending: null, recent: [] })
}

export function setSharedCache(v) {
  writeJSON('shared_cache', { pending: v.pending || null, recent: (v.recent || []).slice(0, 5) })
}

export function getLastPos() {
  return readJSON('last_pos', null)
}

export function setLastPos(fix) {
  writeJSON('last_pos', { lat: Math.round(fix.lat * 1e4) / 1e4, lon: Math.round(fix.lon * 1e4) / 1e4, at: Date.now() })
}

export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}
