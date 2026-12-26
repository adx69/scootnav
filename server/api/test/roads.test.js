import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoadStore, corridor, roadClass } from '../src/roads.js'

// metres -> degrees near Chennai, for building test geometry
const LAT0 = 12.83
const LON0 = 80.05
const m2lat = (m) => LAT0 + m / 111195
const m2lon = (m) => LON0 + m / (111195 * Math.cos((LAT0 * Math.PI) / 180))
const line = (...xy) => xy.map(([x, y]) => [m2lon(x), m2lat(y)]) // [lon, lat] like GeoJSON

// route: 1 km straight north along x = 0
const ROUTE = [0, 250, 500, 750, 1000].map((y) => [m2lat(y), m2lon(0)])

function store() {
  const s = createRoadStore()
  s.add('trunk', undefined, line([0, -200], [0, 1200])) // the road we ride on
  s.add('residential', undefined, line([0, 500], [180, 500])) // side street, near
  s.add('residential', undefined, line([900, 0], [900, 1000])) // 900 m away: dropped
  s.add('tertiary', 'yes', line([-400, 300], [400, 300])) // flyover crossing
  s.add('footway', undefined, line([10, 10], [20, 20])) // not a road: ignored
  return s
}

test('road classes', () => {
  assert.equal(roadClass('trunk'), 0)
  assert.equal(roadClass('tertiary'), 1)
  assert.equal(roadClass('residential'), 2)
  assert.equal(roadClass('service'), 3)
  assert.equal(roadClass('primary_link'), 4)
  assert.equal(roadClass('footway'), -1)
})

test('corridor keeps nearby roads, drops far ones', () => {
  const s = store()
  assert.equal(s.size, 4)
  const c = corridor(s, ROUTE, { bufferM: 250 })
  assert.deepEqual(c.origin, ROUTE[0])
  const codes = c.ways.map((w) => w[0]).sort()
  assert.deepEqual(codes, [0, 2, 1 + 8].sort()) // trunk, side street, flyover (bridge flag)
})

test('long roads are trimmed to the corridor', () => {
  const c = corridor(store(), ROUTE, { bufferM: 250 })
  const flyover = c.ways.find((w) => w[0] === 9)
  // decode and check it stays within ~buffer + one vertex of the route
  let x = flyover[1]
  const xs = [x]
  for (let i = 3; i < flyover.length; i += 2) xs.push((x += flyover[i]))
  assert.ok(Math.min(...xs) >= -401 && Math.max(...xs) <= 401)
})

test('encoding is whole metres with deltas', () => {
  const c = corridor(store(), ROUTE, { bufferM: 250 })
  const side = c.ways.find((w) => w[0] === 2)
  assert.deepEqual(side, [2, 0, 500, 180, 0])
})

test('tiles: keys cover a bbox, roads are cut at the tile edge', async () => {
  const { tile, tileKeysFor } = await import('../src/roads.js')
  assert.equal(tileKeysFor([12.80, 80.00, 12.83, 80.02]).length, 3 * 2)
  const s = createRoadStore()
  // 3 km road running east through tile (1283, 8005)
  s.add('trunk', undefined, [[80.04, 12.835], [80.07, 12.835]])
  const t = tile(s, 1283, 8005)
  assert.deepEqual(t.origin, [12.83, 80.05])
  assert.equal(t.ways.length, 1)
  let x = t.ways[0][1]
  const xs = [x]
  for (let k = 3; k < t.ways[0].length; k += 2) xs.push((x += t.ways[0][k]))
  // tile is ~1085 m wide; allow the 30 m margin plus one 50 m densify step
  assert.ok(Math.min(...xs) >= -85 && Math.max(...xs) <= 1085 + 85, JSON.stringify(xs))
  assert.equal(tile(s, 1290, 8010).ways.length, 0)
})

test('areas: classes, corridor keeps a lake by the route, tiles clip it', async () => {
  const { areaClass, tile } = await import('../src/roads.js')
  assert.equal(areaClass({ natural: 'water' }), 0)
  assert.equal(areaClass({ leisure: 'park' }), 1)
  assert.equal(areaClass({ amenity: 'university' }), 2)
  assert.equal(areaClass({ landuse: 'residential' }), 3)
  assert.equal(areaClass({ amenity: 'cafe' }), -1)

  const s = createRoadStore()
  // ~550 m square lake just east of a north-south route
  const lat0 = 12.835
  const lon0 = 80.052
  const sq = (dLat, dLon, size) => [[lon0 + dLon, lat0 + dLat], [lon0 + dLon + size, lat0 + dLat], [lon0 + dLon + size, lat0 + dLat + size], [lon0 + dLon, lat0 + dLat + size], [lon0 + dLon, lat0 + dLat]]
  s.addArea({ natural: 'water' }, sq(0, 0.001, 0.005))
  s.addArea({ leisure: 'park' }, sq(0, 0.05, 0.005)) // 5 km away: dropped
  s.addArea({ natural: 'water' }, sq(0, -0.0005, 0.0001)) // ~11 m pond: too small
  const route = [[lat0 - 0.002, lon0], [lat0 + 0.008, lon0]]
  const c = corridor(s, route, { bufferM: 250 })
  assert.equal(c.areas.length, 1)
  assert.equal(c.areas[0][0], 0)

  // the lake straddles tiles 1283/1284 x 8005: each tile gets its clipped part
  const t = tile(s, 1283, 8005)
  assert.equal(t.areas.length, 1)
  let y = t.areas[0][2]
  let maxY = y
  for (let k = 4; k < t.areas[0].length; k += 2) maxY = Math.max(maxY, (y += t.areas[0][k]))
  assert.ok(maxY <= 1112 + 10, String(maxY))
})
