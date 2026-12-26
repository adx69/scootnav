const R = 6371000
const toRad = (d) => (d * Math.PI) / 180
const toDeg = (r) => (r * 180) / Math.PI

export function distanceM(a, b) {
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// Bearing in degrees, clockwise from north.
export function bearingDeg(a, b) {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat))
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon))
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

// Local flat projection in metres around an origin (fine for a city).
export function toLocal(origin, p) {
  const x = toRad(p.lon - origin.lon) * R * Math.cos(toRad(origin.lat))
  const y = toRad(p.lat - origin.lat) * R
  return { x, y }
}

// Project a local point (metres, y = north) onto the screen.
// Heading-up: the rider's heading points to the top of the screen.
export function makeProjector({ cx, cy, scale, rider, headingDeg }) {
  const h = toRad(headingDeg || 0)
  const cos = Math.cos(h)
  const sin = Math.sin(h)
  const f = (p) => {
    const dx = p.x - rider.x
    const dy = p.y - rider.y
    const sx = dx * cos - dy * sin
    const up = dx * sin + dy * cos
    return { x: cx + sx * scale, y: cy - up * scale }
  }
  // parameters for hot loops that inline the maths instead of calling f
  f.k = { cos, sin, scale, cx, cy, rx: rider.x, ry: rider.y }
  return f
}

export function formatDist(m) {
  if (m >= 1000) return (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km'
  if (m >= 100) return Math.round(m / 10) * 10 + ' m'
  return Math.max(0, Math.round(m)) + ' m'
}
