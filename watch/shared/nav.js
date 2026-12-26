import { snap } from './route'

// How far before a turn the watch buzzes: fixed minimums, stretched with
// speed so a 1 s GPS update can't jump over the window.
const CUE_PREPARE = 250
const CUE_SOON = 80
const CUE_NOW = 18
const cueWindows = (speed) => ({
  prepare: Math.max(CUE_PREPARE, speed * 20),
  soon: Math.max(CUE_SOON, speed * 8),
  now: Math.max(CUE_NOW, speed * 2.5),
})
const OFF_ROUTE_M = 35
const OFF_ROUTE_FIXES = 3
const ARRIVE_M = 25

export function sideOf(kind) {
  if (kind === 'L' || kind === 'SL' || kind === 'HL' || kind === 'KL') return 'L'
  if (kind === 'R' || kind === 'SR' || kind === 'HR' || kind === 'KR') return 'R'
  if (kind === 'UR' || kind === 'UL') return 'U'
  if (kind === 'RB' || kind === 'RBX') return 'R'
  return null // straight / start / arrive: no turn cue
}

// Follows the rider along a prepared route. Call update() with every fix;
// it returns what the screen needs and which buzz (if any) to play.
export function createNav(route) {
  let seg = 0
  let s = 0
  let offCount = 0
  let arrived = false
  const fired = {}

  function update(fix) {
    const p = route.toLocal(fix)
    const hit = snap(route, p, seg, fix.heading)
    if (hit) {
      seg = hit.seg
      // ignore small backwards jitter
      if (hit.s > s - 15) s = hit.s
      offCount = hit.d > OFF_ROUTE_M ? offCount + 1 : 0
    }
    const offRoute = offCount >= OFF_ROUTE_FIXES

    // next manoeuvre ahead of us (skip START)
    let k = 1
    while (k < route.steps.length - 1 && route.steps[k].s <= s + 3) k++
    const next = route.steps[k]
    const toNext = Math.max(0, next.s - s)

    const remaining = Math.max(0, route.total - s)
    const secsLeft = route.total > 0 ? (route.packet.time * remaining) / route.total : 0

    let cue = null
    if (!offRoute && !arrived) {
      if (remaining < ARRIVE_M) {
        arrived = true
        cue = { type: 'arrive' }
      } else {
        const side = sideOf(next.k)
        const f = fired[k] || (fired[k] = {})
        // a fix jumped over the previous turn's "now" window: still buzz if
        // we're only just past it
        const prevK = k - 1
        const prev = route.steps[prevK]
        const pf = fired[prevK] || (fired[prevK] = {})
        if (prevK >= 1 && sideOf(prev.k) && !pf.now && s - prev.s < 12) {
          pf.prepare = pf.soon = pf.now = true
          cue = { type: 'turn', side: sideOf(prev.k), stage: 'now' }
        } else if (side) {
          const win = cueWindows(fix.speed || 0)
          let stage = null
          if (toNext <= win.now) stage = 'now'
          else if (toNext <= win.soon) stage = 'soon'
          else if (toNext <= win.prepare) stage = 'prepare'
          // fire each stage once; if we skipped ahead, only the latest one
          if (stage && !f[stage]) {
            f.prepare = true
            if (stage !== 'prepare') f.soon = true
            if (stage === 'now') f.now = true
            cue = { type: 'turn', side, stage }
          }
        }
      }
    }

    return {
      s,
      seg,
      offBy: hit ? hit.d : null,
      offRoute,
      arrived,
      stepIndex: k,
      next,
      after: route.steps[k + 1] || null,
      toNext,
      remaining,
      secsLeft,
      cue,
    }
  }

  return { update, route }
}
