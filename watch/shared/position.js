import { Geolocation } from '@zos/sensor'
import { distanceM, bearingDeg } from './geo'
import { pointAtS } from './route'

// Real GPS from the watch. Heading/speed come from consecutive fixes, which
// is steadier on a scooty than the compass (your wrist turns, the road doesn't).
export function createGpsSource(onFix) {
  const gps = new Geolocation()
  let last = null
  let heading = null

  const handler = () => {
    if (gps.getStatus() !== 'A') return
    const now = Date.now()
    const p = { lat: gps.getLatitude(), lon: gps.getLongitude(), t: now }
    let speed = 0
    if (last) {
      const d = distanceM(last, p)
      const dt = (now - last.t) / 1000
      if (dt > 0) speed = d / dt
      if (d > 4) heading = bearingDeg(last, p)
    }
    last = p
    onFix({ lat: p.lat, lon: p.lon, heading, speed, t: now })
  }

  gps.onChange(handler)
  gps.start()

  return {
    kind: 'gps',
    stop() {
      gps.offChange(handler)
      gps.stop()
    },
  }
}

// Pretend ride along a prepared route, one fix per second, so navigation can
// be tested indoors. speedFactor 1 = ~36 km/h; tap the screen to fast-forward.
export function createSimSource(route, onFix, { kmh = 36 } = {}) {
  let s = 0
  let factor = 1
  const timer = setInterval(() => {
    s = Math.min(route.total, s + (kmh / 3.6) * factor)
    const pt = pointAtS(route, s)
    const ll = route.fromLocal(pt)
    onFix({ lat: ll.lat, lon: ll.lon, heading: pt.heading, speed: (kmh / 3.6) * factor, t: Date.now() })
    if (s >= route.total) clearInterval(timer)
  }, 1000)

  return {
    kind: 'sim',
    get factor() {
      return factor
    },
    toggleSpeed() {
      factor = factor === 1 ? 4 : 1
      return factor
    },
    stop() {
      clearInterval(timer)
    },
  }
}
