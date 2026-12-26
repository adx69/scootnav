// Destinations from outside the watch: links shared from Google Maps / Apple
// Maps on the phone (via an iOS Shortcut), and place search.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const num = '(-?\\d{1,3}\\.\\d+)'
const PATTERNS = [
  new RegExp(`!3d${num}!4d${num}`), // Google place pin (exact)
  new RegExp(`[?&](?:q|query|ll|daddr|destination|sll|center)=${num}(?:,|%2C)\\s*\\+?${num}`, 'i'),
  new RegExp(`/search/${num},\\+?${num}`), // google.com/maps/search/12.8,80.0
  new RegExp(`@${num},${num}`), // Google viewport centre (less exact)
  new RegExp(`^\\s*${num}\\s*,\\s*${num}\\s*$`, 'm'), // bare "lat, lon" on its own line
]

const valid = (lat, lon) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)

// Coordinates (and a name, if the link has one) from a URL or text.
export function parseLocation(s) {
  if (!s) return null
  let decoded = s
  try {
    decoded = decodeURIComponent(s)
  } catch {}
  for (const str of [s, decoded]) {
    for (const re of PATTERNS) {
      const m = re.exec(str)
      if (m) {
        const lat = Number(m[1])
        const lon = Number(m[2])
        if (valid(lat, lon)) return { lat, lon, name: nameFromUrl(str) }
      }
    }
  }
  return null
}

export function nameFromUrl(s) {
  const place = /\/maps\/place\/([^/@?]+)/.exec(s)
  if (place) return cleanName(place[1])
  const q = /[?&](?:q|query|daddr|destination)=([^&]+)/i.exec(s)
  if (q && !/^-?\d/.test(q[1])) return cleanName(q[1])
  return null
}

function cleanName(raw) {
  let t = raw.replace(/\+/g, ' ')
  try {
    t = decodeURIComponent(t)
  } catch {}
  t = t.split(',')[0].trim()
  return t ? t.slice(0, 60) : null
}

// Shared text from iOS is usually "Name\nAddress\nhttps://maps.app.goo.gl/…".
export function splitShare(text) {
  const t = String(text || '').trim()
  const url = (t.match(/https?:\/\/[^\s<>"]+/) || [])[0] || null
  const lines = t
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\//.test(l))
  return { url, title: lines[0] ? lines[0].slice(0, 60) : null, rest: lines.slice(1).join(', ') }
}

// Only ever follow links to these hosts (the server must not fetch arbitrary URLs).
const OK_HOSTS = [/(^|\.)google\.[a-z.]+$/, /(^|\.)goo\.gl$/, /^maps\.apple\.com$/, /^maps\.apple$/, /^apple\.co$/]
export function allowedUrl(u) {
  try {
    const url = new URL(u)
    return url.protocol === 'https:' && OK_HOSTS.some((re) => re.test(url.hostname))
  } catch {
    return false
  }
}

// Follow a short link's redirects by hand (max 6), parsing each hop.
async function resolveLink(url, fetchImpl) {
  let cur = url
  for (let hop = 0; hop < 6 && cur && allowedUrl(cur); hop++) {
    const hit = parseLocation(cur)
    if (hit) return { ...hit, url: cur }
    const res = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 ScootNav' } })
    const loc = res.headers.get('location')
    if (loc) {
      cur = new URL(loc, cur).toString()
      continue
    }
    // final page: look for coordinates in the HTML
    const html = (await res.text()).slice(0, 400000)
    const inPage = parseLocation(html)
    if (inPage) return { ...inPage, name: nameFromUrl(cur), url: cur }
    return { url: cur, name: nameFromUrl(cur) }
  }
  return cur ? { url: cur, name: nameFromUrl(cur) } : null
}

// Place search via Photon (OpenStreetMap data), biased to a position.
export async function search(q, near, fetchImpl = fetch) {
  const p = new URLSearchParams({ q: String(q).slice(0, 100), limit: '6', lang: 'en' })
  if (near) {
    p.set('lat', String(near.lat))
    p.set('lon', String(near.lon))
  }
  const res = await fetchImpl(`https://photon.komoot.io/api/?${p}`, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'ScootNav/0.1 (personal navigation)' } })
  if (!res.ok) throw new Error(`search ${res.status}`)
  const data = await res.json()
  return (data.features || []).map((f) => {
    const pr = f.properties || {}
    const [lon, lat] = f.geometry.coordinates
    const name = pr.name || [pr.housenumber, pr.street].filter(Boolean).join(' ') || pr.city || 'Place'
    const detail = [pr.street && pr.name ? pr.street : null, pr.district || pr.locality, pr.city].filter(Boolean).join(', ')
    return { name: name.slice(0, 60), detail: detail.slice(0, 60), lat: round(lat), lon: round(lon) }
  })
}

const round = (v) => Math.round(v * 1e6) / 1e6

// Turn whatever the share sheet sent into a place, or throw.
export async function placeFromShare(text, { fetchImpl = fetch, near } = {}) {
  const { url, title, rest } = splitShare(text)
  let hit = parseLocation(String(text))
  if (!hit && url && allowedUrl(url)) hit = await resolveLink(url, fetchImpl)
  if (hit && hit.lat !== undefined) {
    return { name: title || hit.name || 'Shared place', lat: round(hit.lat), lon: round(hit.lon) }
  }
  // no coordinates anywhere: search for the name (and address) instead
  const query = (hit && hit.name) || [title, rest].filter(Boolean).join(', ')
  if (!query) throw new Error('no place in the shared text')
  const results = await search(query, near, fetchImpl)
  if (!results.length) throw new Error(`could not find "${query.slice(0, 40)}"`)
  return { name: title || results[0].name, lat: results[0].lat, lon: results[0].lon }
}

// Latest shared place + a short history, kept in a JSON file if possible.
export function createDestStore(file) {
  let state = { pending: null, recent: [] }
  try {
    state = { ...state, ...JSON.parse(readFileSync(file, 'utf8')) }
  } catch {}
  const save = () => {
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(state))
    } catch {}
  }
  return {
    get: () => state,
    share(place) {
      const p = { ...place, at: Date.now() }
      state.pending = p
      state.recent = [p, ...state.recent.filter((r) => r.lat !== p.lat || r.lon !== p.lon)].slice(0, 10)
      save()
      return p
    },
  }
}
