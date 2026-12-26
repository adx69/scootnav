import { toLocal } from './geo'

const R = 6371000

// A route packet from the server, prepared for fast lookups on the watch:
// points in local metres, cumulative distance, where each step happens and
// the road class of every segment.
export function prepareRoute(packet) {
  const origin = { lat: packet.pts[0][0], lon: packet.pts[0][1] }
  const xy = packet.pts.map(([lat, lon]) => toLocal(origin, { lat, lon }))
  const cum = [0]
  for (let i = 1; i < xy.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(xy[i].x - xy[i - 1].x, xy[i].y - xy[i - 1].y))
  }

  // road class per segment (segment i = point i -> i + 1)
  const cls = new Array(Math.max(0, xy.length - 1)).fill('R')
  const segs = packet.segs || []
  for (let k = 0; k < segs.length; k++) {
    const from = segs[k][0]
    const to = k + 1 < segs.length ? segs[k + 1][0] : cls.length
    for (let i = from; i < to && i < cls.length; i++) cls[i] = segs[k][1]
  }

  const steps = packet.steps.map((st) => ({ ...st, s: cum[Math.min(st.i, cum.length - 1)] }))

  return {
    packet,
    origin,
    xy,
    cum,
    cls,
    steps,
    total: cum[cum.length - 1],
    toLocal: (p) => toLocal(origin, p),
    fromLocal: (p) => ({
      lat: origin.lat + (p.y / R) * (180 / Math.PI),
      lon: origin.lon + (p.x / (R * Math.cos((origin.lat * Math.PI) / 180))) * (180 / Math.PI),
    }),
  }
}

// Bearing of segment i in degrees clockwise from north.
export function segmentHeading(route, i) {
  const a = route.xy[Math.max(0, Math.min(i, route.xy.length - 2))]
  const b = route.xy[Math.max(1, Math.min(i + 1, route.xy.length - 1))]
  return ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360
}

// Point and heading at distance s along the route.
export function pointAtS(route, s) {
  const { xy, cum } = route
  let i = 1
  while (i < cum.length - 1 && cum[i] < s) i++
  const seg = cum[i] - cum[i - 1] || 1
  const f = Math.min(1, Math.max(0, (s - cum[i - 1]) / seg))
  return {
    x: xy[i - 1].x + (xy[i].x - xy[i - 1].x) * f,
    y: xy[i - 1].y + (xy[i].y - xy[i - 1].y) * f,
    seg: i - 1,
    heading: segmentHeading(route, i - 1),
  }
}

function angleDiff(a, b) {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

// Snap a local point onto the route. Searches near the last known segment
// first (fast, and avoids jumping to the other side of a U-turn), and uses
// the travel heading to break ties between overlapping legs.
export function snap(route, p, hint = 0, headingDeg = null) {
  const { xy, cum } = route
  const n = xy.length - 1
  const search = (from, to) => {
    let best = null
    for (let i = from; i < to; i++) {
      const a = xy[i]
      const b = xy[i + 1]
      const vx = b.x - a.x
      const vy = b.y - a.y
      const len2 = vx * vx + vy * vy || 1
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2))
      const qx = a.x + vx * t
      const qy = a.y + vy * t
      const d = Math.hypot(p.x - qx, p.y - qy)
      let score = d
      if (headingDeg !== null && angleDiff(headingDeg, segmentHeading(route, i)) > 100) score += 60
      if (!best || score < best.score) {
        best = { seg: i, d, score, s: cum[i] + Math.sqrt(len2) * t, x: qx, y: qy }
      }
    }
    return best
  }
  let best = search(Math.max(0, hint - 3), Math.min(n, hint + 60))
  if (!best || best.d > 60) {
    const all = search(0, n)
    if (all && (!best || all.score < best.score)) best = all
  }
  return best
}
