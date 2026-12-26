import { toLocal } from './geo'

// Decode the server's road corridor packet:
//   { origin: [lat, lon], ways: [[code, x0, y0, dx1, dy1, ...], ...] }
// code = road class (0..4) + 8 if it's a bridge/flyover. Coordinates are whole
// metres relative to `origin`, deltas after the first point.
// Returns roads in the same local metres as the prepared route.
export function decodeRoads(packet, route) {
  if (!packet || !packet.ways) return []
  // shift if the packet origin differs from the route's origin
  const o = toLocal(route.origin, { lat: packet.origin[0], lon: packet.origin[1] })
  const out = []
  for (const w of packet.ways) {
    const code = w[0]
    let x = w[1] + o.x
    let y = w[2] + o.y
    const pts = [{ x, y }]
    let minx = x
    let maxx = x
    let miny = y
    let maxy = y
    for (let i = 3; i + 1 < w.length; i += 2) {
      x += w[i]
      y += w[i + 1]
      pts.push({ x, y })
      if (x < minx) minx = x
      if (x > maxx) maxx = x
      if (y < miny) miny = y
      if (y > maxy) maxy = y
    }
    if (pts.length > 1) out.push({ cls: code & 7, bridge: (code & 8) !== 0, pts, minx, maxx, miny, maxy })
  }
  return out
}

// Map areas from the same packet: { areas: [[cls, x0, y0, dx, dy, ...]] },
// cls 0 water, 1 green, 2 campus, 3 built-up. Returns closed rings.
export function decodeAreas(packet, route) {
  if (!packet || !packet.areas) return []
  const o = toLocal(route.origin, { lat: packet.origin[0], lon: packet.origin[1] })
  const out = []
  for (const a of packet.areas) {
    let x = a[1] + o.x
    let y = a[2] + o.y
    const pts = [{ x, y }]
    let minx = x
    let maxx = x
    let miny = y
    let maxy = y
    for (let i = 3; i + 1 < a.length; i += 2) {
      x += a[i]
      y += a[i + 1]
      pts.push({ x, y })
      if (x < minx) minx = x
      if (x > maxx) maxx = x
      if (y < miny) miny = y
      if (y > maxy) maxy = y
    }
    if (pts.length > 2) out.push({ cls: a[0], pts, minx, maxx, miny, maxy })
  }
  return out
}
