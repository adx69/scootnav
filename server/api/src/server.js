import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { buildWatchRoute } from './watchRoute.js'
import { createRoadStore, corridor, tile, tileKeysFor, REGIONS } from './roads.js'
import { placeFromShare, search, createDestStore } from './places.js'

const PORT = Number(process.env.PORT || 3000)
const VALHALLA = process.env.VALHALLA_URL || 'http://localhost:8002'
const API_KEY = process.env.API_KEY || ''
const ROADS_FILES = (process.env.ROADS_FILES || '').split(',').filter(Boolean)
const STATE_FILE = process.env.STATE_FILE || ''
const dests = createDestStore(STATE_FILE)
const CHENNAI = { lat: 12.8231, lon: 80.0444 } // search bias when the watch gives no position

// Road geometry for the map; loads in the background so routing works at once.
const roads = createRoadStore()
let roadsReady = false
;(async () => {
  for (const f of ROADS_FILES) {
    const n = await roads.loadGeojsonSeq(f)
    console.log(`roads: ${n} ways from ${f}`)
  }
  roadsReady = true
  console.log(`roads ready: ${roads.size} ways, ${roads.areaCount} areas`)
})().catch((e) => console.error('roads load failed', e))

// Offline map tiles, built on first request and kept in memory.
const tileCache = new Map()
function getTile(i, j) {
  const key = `${i}_${j}`
  if (!tileCache.has(key)) tileCache.set(key, JSON.stringify(tile(roads, i, j)))
  return tileCache.get(key)
}

// Recent routes, so the watch can fetch the road corridor in a second request.
const recent = new Map()
function remember(pts) {
  const id = randomBytes(6).toString('hex')
  recent.set(id, pts)
  if (recent.size > 50) recent.delete(recent.keys().next().value)
  return id
}

async function valhalla(path, body) {
  const res = await fetch(VALHALLA + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(json.error || `valhalla ${res.status}`)
    err.status = res.status === 400 ? 400 : 502
    throw err
  }
  return json
}

function validPoint(p) {
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180
}

async function route({ from, to }) {
  if (!validPoint(from) || !validPoint(to)) {
    const err = new Error('from/to must be {lat, lon}')
    err.status = 400
    throw err
  }
  const r = await valhalla('/route', {
    locations: [
      { lat: from.lat, lon: from.lon },
      { lat: to.lat, lon: to.lon },
    ],
    costing: 'motor_scooter',
    costing_options: { motor_scooter: { top_speed: 60, use_primary: 0.6 } },
    directions_options: { units: 'kilometers', language: 'en-US' },
  })
  const leg = r.trip.legs[0]

  // Per-edge attributes (bridge = flyover, service roads, road class) for the
  // exact route shape. If this fails we still return a usable route.
  let edges = []
  try {
    const t = await valhalla('/trace_attributes', {
      encoded_polyline: leg.shape,
      shape_match: 'edge_walk',
      costing: 'motor_scooter',
      filters: {
        attributes: [
          'edge.use',
          'edge.road_class',
          'edge.bridge',
          'edge.tunnel',
          'edge.names',
          'edge.begin_shape_index',
          'edge.end_shape_index',
        ],
        action: 'include',
      },
    })
    edges = t.edges || []
  } catch (e) {
    console.warn('trace_attributes failed:', e.message)
  }

  const packet = buildWatchRoute(r.trip, edges)
  packet.id = remember(packet.pts)
  return packet
}

function send(res, status, body) {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) })
  res.end(data)
}

async function readText(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 })
  }
  return raw
}

async function readJson(req) {
  const raw = await readText(req)
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 })
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  try {
    if (url.pathname === '/health') {
      let up = 'down'
      try {
        await valhalla('/status')
        up = 'up'
      } catch {}
      return send(res, 200, { ok: true, valhalla: up, roads: roadsReady ? roads.size : 'loading' })
    }

    if (API_KEY && req.headers['x-api-key'] !== API_KEY) return send(res, 401, { error: 'unauthorized' })

    if (url.pathname === '/route' && req.method === 'POST') {
      return send(res, 200, await route(await readJson(req)))
    }

    if (url.pathname === '/roads' && req.method === 'GET') {
      const pts = recent.get(url.searchParams.get('id') || '')
      if (!pts) return send(res, 404, { error: 'unknown route id' })
      return send(res, 200, corridor(roads, pts))
    }

    if (url.pathname === '/regions') {
      return send(res, 200, Object.entries(REGIONS).map(([id, r]) => ({ id, name: r.name, bbox: r.bbox })))
    }

    // list of non-empty tiles in a region, with sizes, for the watch to download
    if (url.pathname === '/pack') {
      const region = REGIONS[url.searchParams.get('region') || '']
      if (!region) return send(res, 404, { error: 'unknown region' })
      if (!roadsReady) return send(res, 503, { error: 'roads still loading' })
      const tiles = []
      for (const [i, j] of tileKeysFor(region.bbox)) {
        const t = getTile(i, j)
        if (!t.includes('"ways":[]') || !t.includes('"areas":[]')) tiles.push([i, j, t.length])
      }
      return send(res, 200, { region: url.searchParams.get('region'), name: region.name, tiles })
    }

    if (url.pathname === '/tile') {
      const i = Number(url.searchParams.get('i'))
      const j = Number(url.searchParams.get('j'))
      if (!Number.isInteger(i) || !Number.isInteger(j)) return send(res, 400, { error: 'i, j required' })
      const data = getTile(i, j)
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) })
      return res.end(data)
    }

    // several tiles in one response: ?k=1282_8004,1282_8005 (the watch batches
    // its downloads because each request through the phone is slow)
    if (url.pathname === '/tiles') {
      const keys = (url.searchParams.get('k') || '').split(',').filter(Boolean)
      if (!keys.length || keys.length > 60) return send(res, 400, { error: '1-60 keys' })
      const parts = []
      for (const k of keys) {
        const m = /^(-?\d+)_(-?\d+)$/.exec(k)
        if (!m) return send(res, 400, { error: 'bad key ' + k })
        parts.push(getTile(Number(m[1]), Number(m[2])))
      }
      const data = '{"tiles":[' + parts.join(',') + ']}'
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) })
      return res.end(data)
    }

    // From the iPhone Shortcut: whatever the share sheet gave (Google Maps
    // link, Apple Maps link, "lat,lon", or just a name).
    if (url.pathname === '/share' && req.method === 'POST') {
      // JSON { text } from the Shortcut, or the shared text as a plain body
      const raw = await readText(req)
      let body = raw
      try {
        body = JSON.parse(raw)
      } catch {}
      const text = typeof body === 'string' ? body : body && (body.text || body.url || body.input)
      if (!text) return send(res, 400, { error: 'send { "text": "…" }' })
      try {
        const place = dests.share(await placeFromShare(String(text).slice(0, 4000), { near: CHENNAI }))
        console.log(`shared: ${place.name}`)
        return send(res, 200, { ok: true, message: `Sent to watch: ${place.name}`, place })
      } catch (e) {
        return send(res, 422, { error: e.message })
      }
    }

    if (url.pathname === '/dest') return send(res, 200, dests.get())

    if (url.pathname === '/search') {
      const q = (url.searchParams.get('q') || '').trim()
      if (!q) return send(res, 400, { error: 'q required' })
      const lat = Number(url.searchParams.get('lat'))
      const lon = Number(url.searchParams.get('lon'))
      const near = Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : CHENNAI
      return send(res, 200, { results: await search(q, near) })
    }

    send(res, 404, { error: 'not found' })
  } catch (e) {
    console.error(e)
    send(res, e.status || 500, { error: e.message })
  }
})

server.listen(PORT, () => console.log(`scootnav api on :${PORT}, valhalla at ${VALHALLA}`))
