// Turns a Valhalla trip + trace_attributes edges into a small packet the watch
// can store and use offline:
//   { v, dist, time, pts: [[lat, lon]...], steps: [...], segs: [[startIdx, cls]...] }
// cls: M = main road (trunk/primary/motorway), F = flyover (bridge),
//      S = service road, R = other road

export function decodePolyline6(str) {
  const pts = []
  let i = 0
  let lat = 0
  let lon = 0
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0
      let result = 0
      let b
      do {
        b = str.charCodeAt(i++) - 63
        result |= (b & 0x1f) << shift
        shift += 5
      } while (b >= 0x20)
      const d = result & 1 ? ~(result >> 1) : result >> 1
      if (which === 0) lat += d
      else lon += d
    }
    pts.push([lat / 1e6, lon / 1e6])
  }
  return pts
}

// Valhalla maneuver type -> compact kind code the watch draws an arrow for.
const KIND = {
  1: 'START', 2: 'START', 3: 'START',
  4: 'ARRIVE', 5: 'ARRIVE', 6: 'ARRIVE',
  7: 'S', 8: 'S', 22: 'S', 17: 'S', 25: 'S',
  9: 'SR', 10: 'R', 11: 'HR', 12: 'UR', 13: 'UL', 14: 'HL', 15: 'L', 16: 'SL',
  18: 'SR', 19: 'SL', 20: 'SR', 21: 'SL',
  23: 'KR', 24: 'KL',
  26: 'RB', 27: 'RBX',
  37: 'SR', 38: 'SL',
}

const WORDS = {
  START: 'Start', ARRIVE: 'Arrive', S: 'Continue',
  L: 'Turn left', R: 'Turn right', SL: 'Bear left', SR: 'Bear right',
  HL: 'Sharp left', HR: 'Sharp right', KL: 'Keep left', KR: 'Keep right',
  UR: 'U-turn', UL: 'U-turn', RB: 'Roundabout', RBX: 'Exit roundabout',
}

const MAIN = new Set(['motorway', 'trunk', 'primary'])

// Short names for a small round screen.
const ALIASES = {
  'Grand Southern Trunk Road': 'GST Road',
  'Old Mahabalipuram Road': 'OMR',
  'East Coast Road': 'ECR',
  'Grand Northern Trunk Road': 'GNT Road',
  'Inner Ring Road': 'Inner Ring Rd',
}

// Prefer a real name over a route number ("NH32"), then shorten it.
export function shortStreet(names) {
  if (!names || !names.length) return ''
  const named = names.find((n) => !/^(NH|SH|MDR|AH)\s?-?\d/i.test(n)) || names[0]
  return ALIASES[named] || named.replace(/\bRoad\b/g, 'Rd').replace(/\bStreet\b/g, 'St')
}

export function edgeClass(e) {
  if (!e) return 'R'
  if (e.bridge) return 'F'
  if (e.use === 'service_road' || e.road_class === 'service_other') return 'S'
  if (MAIN.has(e.road_class)) return 'M'
  return 'R'
}

function edgeStartingAt(edges, idx) {
  return edges.find((e) => e.begin_shape_index === idx)
}
function edgeEndingAt(edges, idx) {
  return edges.find((e) => e.end_shape_index === idx)
}

// Chennai-style hints: is this manoeuvre about getting onto / off a flyover,
// a service road or a ramp?
export function hintFor(edges, beginIdx) {
  const next = edgeStartingAt(edges, beginIdx)
  const prev = edgeEndingAt(edges, beginIdx)
  if (!next) return ''
  const nc = edgeClass(next)
  const pc = edgeClass(prev)
  if (next.use === 'ramp') return next.bridge ? 'Flyover ramp' : 'Take the ramp'
  if (nc === 'F' && pc !== 'F') return 'Take flyover'
  if (pc === 'F' && nc !== 'F') return 'Leave flyover'
  // OSM tags campus lanes and driveways as "service" too, so only call it a
  // service road when you leave a main road for it (GST Road style).
  if (nc === 'S' && pc === 'M') return 'Service road'
  if (pc === 'S' && nc === 'M') return 'Join main road'
  return ''
}

const round5 = (n) => Math.round(n * 1e5) / 1e5

export function buildWatchRoute(trip, edges = []) {
  const leg = trip.legs[0]
  const pts = decodePolyline6(leg.shape).map(([la, lo]) => [round5(la), round5(lo)])

  const steps = leg.maneuvers.map((m) => {
    const k = KIND[m.type] || 'S'
    const street = shortStreet(m.street_names)
    let text = WORDS[k]
    if (k === 'RB' && m.roundabout_exit_count) text = `Roundabout, exit ${m.roundabout_exit_count}`
    return {
      i: m.begin_shape_index,
      k,
      text,
      street,
      dist: Math.round(m.length * 1000), // length of this step, metres
      time: Math.round(m.time),
      hint: hintFor(edges, m.begin_shape_index),
    }
  })

  const segs = []
  for (const e of edges) {
    const cls = edgeClass(e)
    if (!segs.length || segs[segs.length - 1][1] !== cls) segs.push([e.begin_shape_index, cls])
  }

  return {
    v: 1,
    dist: Math.round(trip.summary.length * 1000),
    time: Math.round(trip.summary.time),
    pts,
    steps,
    segs,
  }
}
