import { createReadStream, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

// Road geometry for the map drawn under the route. Loaded once at startup from
// GeoJSON-sequence files made by `osmium export` (see docker-compose osm-prep),
// kept in a coarse grid so a route corridor can be cut out quickly.

const CELL = 0.01 // degrees (~1.1 km)
const R = 6371000

// road class codes shared with the watch (watch/shared/roads.js)
export function roadClass(highway) {
  if (!highway) return -1
  if (highway.endsWith('_link')) return 4
  switch (highway) {
    case 'motorway':
    case 'trunk':
    case 'primary':
      return 0
    case 'secondary':
    case 'tertiary':
      return 1
    case 'residential':
    case 'unclassified':
    case 'living_street':
    case 'road':
      return 2
    case 'service':
      return 3
    default:
      return -1
  }
}

// Map areas: 0 water, 1 green (parks, woods, fields), 2 campus/hospital,
// 3 built-up (residential/commercial/industrial). -1 = not drawn.
const GREEN_LEISURE = new Set(['park', 'garden', 'pitch', 'golf_course', 'nature_reserve', 'common'])
const GREEN_LANDUSE = new Set(['grass', 'forest', 'meadow', 'recreation_ground', 'village_green', 'cemetery', 'orchard', 'farmland'])
const GREEN_NATURAL = new Set(['wood', 'scrub', 'grassland', 'wetland', 'heath'])
export function areaClass(p) {
  if (p.natural === 'water' || p.water || p.waterway === 'riverbank' || p.landuse === 'reservoir' || p.landuse === 'basin') return 0
  if (GREEN_LEISURE.has(p.leisure) || GREEN_LANDUSE.has(p.landuse) || GREEN_NATURAL.has(p.natural)) return 1
  if (['university', 'college', 'school', 'hospital'].includes(p.amenity) || p.landuse === 'education') return 2
  if (['residential', 'commercial', 'industrial', 'retail'].includes(p.landuse)) return 3
  return -1
}
const MIN_AREA_M2 = [600, 1500, 3000, 5000]

const isBridge = (v) => v !== undefined && v !== null && v !== 'no' && v !== false

export function createRoadStore() {
  const ways = [] // { code, coords: Float64Array [lat, lon, lat, lon, ...] }
  const grid = new Map() // "i,j" -> Set<wayIndex>

  function add(highway, bridge, lonLatCoords) {
    const cls = roadClass(highway)
    if (cls < 0 || !lonLatCoords || lonLatCoords.length < 2) return
    const coords = new Float64Array(lonLatCoords.length * 2)
    lonLatCoords.forEach(([lon, lat], k) => {
      coords[2 * k] = lat
      coords[2 * k + 1] = lon
    })
    const idx = ways.length
    ways.push({ code: cls + (isBridge(bridge) ? 8 : 0), coords })
    for (let k = 0; k < coords.length; k += 2) {
      const key = `${Math.floor(coords[k] / CELL)},${Math.floor(coords[k + 1] / CELL)}`
      let set = grid.get(key)
      if (!set) grid.set(key, (set = new Set()))
      set.add(idx)
    }
  }

  // areas: outer rings only, indexed by every cell their bbox touches
  const areas = [] // { code, coords, minLat, minLon, maxLat, maxLon }
  const agrid = new Map()
  function addArea(props, lonLatRing) {
    const cls = areaClass(props || {})
    if (cls < 0 || !lonLatRing || lonLatRing.length < 4) return
    const coords = new Float64Array(lonLatRing.length * 2)
    let minLat = Infinity
    let minLon = Infinity
    let maxLat = -Infinity
    let maxLon = -Infinity
    lonLatRing.forEach(([lon, lat], k) => {
      coords[2 * k] = lat
      coords[2 * k + 1] = lon
      minLat = Math.min(minLat, lat)
      maxLat = Math.max(maxLat, lat)
      minLon = Math.min(minLon, lon)
      maxLon = Math.max(maxLon, lon)
    })
    const idx = areas.length
    areas.push({ code: cls, coords, minLat, minLon, maxLat, maxLon })
    for (let i = Math.floor(minLat / CELL); i <= Math.floor(maxLat / CELL); i++) {
      for (let j = Math.floor(minLon / CELL); j <= Math.floor(maxLon / CELL); j++) {
        const key = `${i},${j}`
        let set = agrid.get(key)
        if (!set) agrid.set(key, (set = new Set()))
        set.add(idx)
      }
    }
  }

  function areaCandidates(minLat, minLon, maxLat, maxLon) {
    const out = new Set()
    for (let i = Math.floor(minLat / CELL); i <= Math.floor(maxLat / CELL); i++) {
      for (let j = Math.floor(minLon / CELL); j <= Math.floor(maxLon / CELL); j++) {
        const set = agrid.get(`${i},${j}`)
        if (set) for (const a of set) out.add(a)
      }
    }
    return out
  }

  async function loadGeojsonSeq(file) {
    if (!existsSync(file)) return 0
    const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
    let n = 0
    for await (let line of rl) {
      line = line.replace(/^\x1e/, '').trim()
      if (!line) continue
      let f
      try {
        f = JSON.parse(line)
      } catch {
        continue
      }
      const g = f.geometry
      if (!g) continue
      const p = f.properties || {}
      if (g.type === 'LineString') {
        if (!p.highway) continue
        add(p.highway, p.bridge, g.coordinates)
      } else if (g.type === 'Polygon') {
        addArea(p, g.coordinates[0])
      } else if (g.type === 'MultiPolygon') {
        for (const poly of g.coordinates) addArea(p, poly[0])
      } else continue
      n++
    }
    return n
  }

  function candidates(minLat, minLon, maxLat, maxLon) {
    const out = new Set()
    for (let i = Math.floor(minLat / CELL); i <= Math.floor(maxLat / CELL); i++) {
      for (let j = Math.floor(minLon / CELL); j <= Math.floor(maxLon / CELL); j++) {
        const set = grid.get(`${i},${j}`)
        if (set) for (const w of set) out.add(w)
      }
    }
    return out
  }

  return { add, addArea, loadGeojsonSeq, candidates, areaCandidates, ways, areas, get size() {
    return ways.length
  }, get areaCount() {
    return areas.length
  } }
}


// Cut ways down to the vertices where inside(x, y) holds (plus one vertex on
// each side), simplify, and encode as [code, x0, y0, dx, dy, ...] in metres.
function cutWays(store, cands, proj, inside, tolM) {
  const out = []
  for (const wi of cands) {
    const w = store.ways[wi]
    const c = w.coords
    // densify long pieces so a road that crosses the corridor with both
    // vertices far outside it is still caught (simplify() removes the extras)
    const pts = []
    for (let k = 0; k < c.length; k += 2) {
      const p = proj(c[k], c[k + 1])
      if (pts.length) {
        const q = pts[pts.length - 1]
        const steps = Math.floor(Math.hypot(p[0] - q[0], p[1] - q[1]) / 50)
        for (let t = 1; t <= steps; t++) {
          const f = t / (steps + 1)
          pts.push([q[0] + (p[0] - q[0]) * f, q[1] + (p[1] - q[1]) * f])
        }
      }
      pts.push(p)
    }
    const isIn = pts.map(([x, y]) => inside(x, y))
    // runs of vertices near the route, plus one vertex either side so the
    // road visibly continues out of the corridor
    let i = 0
    while (i < pts.length) {
      if (!isIn[i]) {
        i++
        continue
      }
      let j = i
      while (j + 1 < pts.length && isIn[j + 1]) j++
      const run = pts.slice(Math.max(0, i - 1), Math.min(pts.length, j + 2))
      const simple = simplify(run, tolM)
      if (simple.length >= 2) {
        const enc = [w.code, Math.round(simple[0][0]), Math.round(simple[0][1])]
        let px = enc[1]
        let py = enc[2]
        for (let k = 1; k < simple.length; k++) {
          const x = Math.round(simple[k][0])
          const y = Math.round(simple[k][1])
          if (x === px && y === py) continue
          enc.push(x - px, y - py)
          px = x
          py = y
        }
        if (enc.length >= 5) out.push(enc)
      }
      i = j + 1
    }
  }
  return out
}

// Encode projected rings as [code, x0, y0, dx, dy, ...]; drop tiny ones.
function encodeRing(code, ring, tolM) {
  if (ring.length < 3) return null
  let a2 = 0
  for (let k = 0; k < ring.length; k++) {
    const [x1, y1] = ring[k]
    const [x2, y2] = ring[(k + 1) % ring.length]
    a2 += x1 * y2 - x2 * y1
  }
  if (Math.abs(a2) / 2 < MIN_AREA_M2[code]) return null
  const closed = [...ring, ring[0]]
  const simple = simplify(closed, tolM)
  if (simple.length < 4) return null
  simple.pop()
  const enc = [code, Math.round(simple[0][0]), Math.round(simple[0][1])]
  let px = enc[1]
  let py = enc[2]
  for (let k = 1; k < simple.length; k++) {
    const x = Math.round(simple[k][0])
    const y = Math.round(simple[k][1])
    if (x === px && y === py) continue
    enc.push(x - px, y - py)
    px = x
    py = y
  }
  return enc.length >= 7 ? enc : null
}

// Sutherland-Hodgman clip of a ring to an axis-aligned box.
function clipRing(ring, x0, y0, x1, y1) {
  const edges = [
    (p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= y0, (p) => p[1] <= y1,
  ]
  const cut = [
    (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])] },
    (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])] },
    (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0] },
    (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1] },
  ]
  let out = ring
  for (let e = 0; e < 4 && out.length; e++) {
    const inp = out
    out = []
    for (let k = 0; k < inp.length; k++) {
      const cur = inp[k]
      const prev = inp[(k + inp.length - 1) % inp.length]
      const cIn = edges[e](cur)
      const pIn = edges[e](prev)
      if (cIn) {
        if (!pIn) out.push(cut[e](prev, cur))
        out.push(cur)
      } else if (pIn) out.push(cut[e](prev, cur))
    }
  }
  return out
}

function projectRing(a, proj) {
  const ring = []
  for (let k = 0; k < a.coords.length; k += 2) ring.push(proj(a.coords[k], a.coords[k + 1]))
  if (ring.length > 1) {
    const f = ring[0]
    const l = ring[ring.length - 1]
    if (f[0] === l[0] && f[1] === l[1]) ring.pop()
  }
  return ring
}

// ---- corridor --------------------------------------------------------------

function projector(origin) {
  const kx = R * Math.cos((origin[0] * Math.PI) / 180) * (Math.PI / 180)
  const ky = R * (Math.PI / 180)
  return (lat, lon) => [(lon - origin[1]) * kx, (lat - origin[0]) * ky]
}

function distToSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const len2 = vx * vx + vy * vy || 1
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2))
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t))
}

// Douglas-Peucker on [[x, y], ...]
function simplify(pts, tol) {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let best = -1
    let bestD = tol
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1])
      if (d > bestD) {
        bestD = d
        best = i
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([a, best], [best, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

// Roads within `bufferM` of the route, as a compact packet for the watch:
//   { origin: [lat, lon], ways: [[code, x0, y0, dx, dy, ...]] }  (whole metres)
export function corridor(store, routePts, { bufferM = 250, tolM = 4 } = {}) {
  const origin = routePts[0]
  const proj = projector(origin)
  const route = routePts.map(([lat, lon]) => proj(lat, lon))

  // bucket route segments into a 100 m grid for fast distance checks
  const B = 100
  const buckets = new Map()
  for (let i = 0; i + 1 < route.length; i++) {
    const [ax, ay] = route[i]
    const [bx, by] = route[i + 1]
    for (let x = Math.floor(Math.min(ax, bx) / B); x <= Math.floor(Math.max(ax, bx) / B); x++) {
      for (let y = Math.floor(Math.min(ay, by) / B); y <= Math.floor(Math.max(ay, by) / B); y++) {
        const k = `${x},${y}`
        if (!buckets.has(k)) buckets.set(k, [])
        buckets.get(k).push(i)
      }
    }
  }
  const reach = Math.ceil(bufferM / B)
  const near = (x, y) => {
    const bx = Math.floor(x / B)
    const by = Math.floor(y / B)
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        const segs = buckets.get(`${bx + i},${by + j}`)
        if (!segs) continue
        for (const s of segs) {
          const [ax, ay] = route[s]
          const [cx, cy] = route[s + 1]
          if (distToSeg(x, y, ax, ay, cx, cy) <= bufferM) return true
        }
      }
    }
    return false
  }

  let minLat = Infinity
  let minLon = Infinity
  let maxLat = -Infinity
  let maxLon = -Infinity
  for (const [lat, lon] of routePts) {
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    minLon = Math.min(minLon, lon)
    maxLon = Math.max(maxLon, lon)
  }
  const dLat = bufferM / 111000
  const dLon = bufferM / (111000 * Math.cos((origin[0] * Math.PI) / 180))
  const cands = store.candidates(minLat - dLat, minLon - dLon, maxLat + dLat, maxLon + dLon)

  // areas: clipped to the box around the buffered route
  const out = []
  if (store.areaCandidates) {
    let bx0 = Infinity
    let by0 = Infinity
    let bx1 = -Infinity
    let by1 = -Infinity
    for (const [x, y] of route) {
      bx0 = Math.min(bx0, x)
      by0 = Math.min(by0, y)
      bx1 = Math.max(bx1, x)
      by1 = Math.max(by1, y)
    }
    for (const ai of store.areaCandidates(minLat - dLat, minLon - dLon, maxLat + dLat, maxLon + dLon)) {
      const a = store.areas[ai]
      const ring = projectRing(a, proj)
      // keep only areas that come near the route somewhere
      const dense = []
      for (let k = 0; k < ring.length; k++) {
        const p = ring[k]
        const q = ring[(k + 1) % ring.length]
        const steps = Math.floor(Math.hypot(q[0] - p[0], q[1] - p[1]) / 50)
        dense.push(p)
        for (let t = 1; t <= steps; t++) dense.push([p[0] + ((q[0] - p[0]) * t) / (steps + 1), p[1] + ((q[1] - p[1]) * t) / (steps + 1)])
      }
      const inside = route.some(([x, y]) => pointInRing(x, y, ring))
      if (!inside && !dense.some(([x, y]) => near(x, y))) continue
      const enc = encodeRing(a.code, clipRing(ring, bx0 - bufferM, by0 - bufferM, bx1 + bufferM, by1 + bufferM), Math.max(tolM, 6))
      if (enc) out.push(enc)
    }
  }
  return { origin, ways: cutWays(store, cands, proj, near, tolM), areas: out }
}

function pointInRing(x, y, ring) {
  let inside = false
  for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
    const [xi, yi] = ring[k]
    const [xj, yj] = ring[l]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// ---- tiles (offline packs) -------------------------------------------------

export const TILE = CELL

// Areas the watch can download for offline use. bbox: [minLat, minLon, maxLat, maxLon]
export const REGIONS = {
  srm: { name: 'SRM / GST Road', bbox: [12.78, 79.98, 12.93, 80.13] },
  patna: { name: 'Patna', bbox: [25.56, 85.02, 25.66, 85.24] },
}

export function tileKeysFor(bbox) {
  const [minLat, minLon, maxLat, maxLon] = bbox
  const keys = []
  for (let i = Math.floor(minLat / CELL); i <= Math.floor((maxLat - 1e-9) / CELL); i++) {
    for (let j = Math.floor(minLon / CELL); j <= Math.floor((maxLon - 1e-9) / CELL); j++) keys.push([i, j])
  }
  return keys
}

// One tile: roads inside cell (i, j) plus a small margin so lines meet across
// tile edges. Same packet format as the corridor, origin = SW corner.
export function tile(store, i, j, { marginM = 30, tolM = 4 } = {}) {
  const lat0 = Number((i * CELL).toFixed(6))
  const lon0 = Number((j * CELL).toFixed(6))
  const origin = [lat0, lon0]
  const proj = projector(origin)
  const [wM, hM] = proj(lat0 + CELL, lon0 + CELL)
  const dLat = marginM / 111000
  const dLon = marginM / (111000 * Math.cos((lat0 * Math.PI) / 180))
  const cands = store.candidates(lat0 - dLat, lon0 - dLon, lat0 + CELL + dLat, lon0 + CELL + dLon)
  const inside = (x, y) => x >= -marginM && x <= wM + marginM && y >= -marginM && y <= hM + marginM
  const areas = []
  if (store.areaCandidates) {
    for (const ai of store.areaCandidates(lat0 - dLat, lon0 - dLon, lat0 + CELL + dLat, lon0 + CELL + dLon)) {
      const ring = clipRing(projectRing(store.areas[ai], proj), -10, -10, wM + 10, hM + 10)
      const enc = encodeRing(store.areas[ai].code, ring, Math.max(tolM, 6))
      if (enc) areas.push(enc)
    }
  }
  return { i, j, origin, ways: cutWays(store, cands, proj, inside, tolM), areas }
}
