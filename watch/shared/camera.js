import { pointAtS } from './route'

// The map "camera": where we look, which way is up and how far we zoom.
// Called every frame (~3/s). GPS gives one fix per second, so between fixes
// we move the dot forward at the last known speed and ease rotation/zoom.

const LOOK_AHEAD_S = 10 // seconds of road to show ahead of you
const MIN_AHEAD_M = 90
const MAX_AHEAD_M = 350
const MIN_TURN_AHEAD_M = 45

// easing factors below are tuned for ~333 ms frames; scale them to the real
// frame time so motion looks the same at any frame rate
function ease(a, dtMs) {
  const k = Math.min(3, Math.max(0.2, dtMs / 333))
  return 1 - Math.pow(1 - a, k)
}

function angleDelta(from, to) {
  return ((to - from + 540) % 360) - 180
}

export function createCamera() {
  const cam = { s: null, heading: null, scale: null, lastNow: null }

  // fix: { s, t, speed, toNext } from the last nav update
  // mapPx: pixels between the rider dot and the top panel
  cam.step = function (route, fix, now, mapPx) {
    const speed = Math.max(0, fix.speed || 0)
    const frameMs = cam.lastNow === null ? 333 : Math.max(1, now - cam.lastNow)
    cam.lastNow = now

    // dead-reckon forward from the last fix, at most 1.5 s worth
    const dt = Math.min(1.5, Math.max(0, (now - fix.t) / 1000))
    const targetS = Math.min(route.total, fix.s + speed * dt)
    cam.s = cam.s === null ? targetS : cam.s + (targetS - cam.s) * ease(0.6, frameMs)

    // heading: look a little down the road so the map starts turning
    // before the bend instead of snapping at it
    const lead = Math.max(15, speed * 2)
    const a = pointAtS(route, cam.s)
    const b = pointAtS(route, Math.min(route.total, cam.s + lead))
    const dx = b.x - a.x
    const dy = b.y - a.y
    const targetH = dx * dx + dy * dy > 1 ? ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 : a.heading
    cam.heading = cam.heading === null ? targetH : (cam.heading + angleDelta(cam.heading, targetH) * ease(0.35, frameMs) + 360) % 360

    // zoom: ~10 s of road ahead; near a turn, zoom so the turn sits in the
    // middle of the map
    let ahead = Math.min(MAX_AHEAD_M, Math.max(MIN_AHEAD_M, speed * LOOK_AHEAD_S))
    const toNext = Math.max(0, fix.toNext - (cam.s - fix.s))
    if (toNext < ahead) ahead = Math.max(MIN_TURN_AHEAD_M, toNext * 1.6)
    const targetScale = mapPx / ahead
    cam.scale = cam.scale === null ? targetScale : cam.scale + (targetScale - cam.scale) * ease(0.3, frameMs)

    cam.toNext = toNext
    cam.remaining = Math.max(0, route.total - cam.s)
    return cam
  }

  return cam
}
