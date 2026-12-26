import test from 'node:test'
import assert from 'node:assert/strict'
import { decodePolyline6, buildWatchRoute, hintFor, edgeClass, shortStreet } from '../src/watchRoute.js'

function encode6(points) {
  let out = ''
  let pl = 0
  let pn = 0
  const enc = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1
    let s = ''
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    return s + String.fromCharCode(v + 63)
  }
  for (const [la, lo] of points) {
    const a = Math.round(la * 1e6)
    const b = Math.round(lo * 1e6)
    out += enc(a - pl) + enc(b - pn)
    pl = a
    pn = b
  }
  return out
}

const PTS = [
  [12.8231, 80.0444],
  [12.8260, 80.0460],
  [12.8300, 80.0500],
  [12.8350, 80.0540],
  [12.8454, 80.0611],
]

const EDGES = [
  { begin_shape_index: 0, end_shape_index: 1, road_class: 'residential', use: 'road' },
  { begin_shape_index: 1, end_shape_index: 2, road_class: 'trunk', use: 'road' },
  { begin_shape_index: 2, end_shape_index: 3, road_class: 'trunk', use: 'road', bridge: true },
  { begin_shape_index: 3, end_shape_index: 4, road_class: 'service_other', use: 'service_road' },
]

const TRIP = {
  summary: { length: 3.4, time: 540 },
  legs: [
    {
      shape: encode6(PTS),
      maneuvers: [
        { type: 1, begin_shape_index: 0, length: 0.4, time: 60, street_names: ['SRM Road'] },
        { type: 10, begin_shape_index: 1, length: 0.6, time: 80, street_names: ['NH32', 'Grand Southern Trunk Road'] },
        { type: 22, begin_shape_index: 2, length: 0.7, time: 70 },
        { type: 24, begin_shape_index: 3, length: 1.7, time: 330 },
        { type: 4, begin_shape_index: 4, length: 0, time: 0 },
      ],
    },
  ],
}

test('decodes polyline6', () => {
  const got = decodePolyline6(encode6(PTS))
  got.forEach(([la, lo], i) => {
    assert.ok(Math.abs(la - PTS[i][0]) < 1e-6)
    assert.ok(Math.abs(lo - PTS[i][1]) < 1e-6)
  })
})

test('classifies edges', () => {
  assert.equal(edgeClass(EDGES[1]), 'M')
  assert.equal(edgeClass(EDGES[2]), 'F')
  assert.equal(edgeClass(EDGES[3]), 'S')
  assert.equal(edgeClass(EDGES[0]), 'R')
})

test('flyover / service road hints', () => {
  assert.equal(hintFor(EDGES, 2), 'Take flyover')
  assert.equal(hintFor(EDGES, 3), 'Leave flyover')
  assert.equal(hintFor(EDGES, 1), '')
})

test('builds compact watch route', () => {
  const r = buildWatchRoute(TRIP, EDGES)
  assert.equal(r.dist, 3400)
  assert.equal(r.time, 540)
  assert.equal(r.pts.length, 5)
  assert.deepEqual(r.steps.map((s) => s.k), ['START', 'R', 'S', 'KL', 'ARRIVE'])
  assert.equal(r.steps[1].text, 'Turn right')
  assert.equal(r.steps[1].street, 'GST Road')
  assert.equal(r.steps[2].hint, 'Take flyover')
  assert.deepEqual(r.segs, [[0, 'R'], [1, 'M'], [2, 'F'], [3, 'S']])
})

test('works without edge attributes', () => {
  const r = buildWatchRoute(TRIP, [])
  assert.equal(r.steps.length, 5)
  assert.deepEqual(r.segs, [])
})

test('short street names', () => {
  assert.equal(shortStreet(['NH32', 'Grand Southern Trunk Road']), 'GST Road')
  assert.equal(shortStreet(['NH32']), 'NH32')
  assert.equal(shortStreet(['Bailey Road']), 'Bailey Rd')
  assert.equal(shortStreet(undefined), '')
})
