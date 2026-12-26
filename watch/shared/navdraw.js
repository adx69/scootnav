import { makeProjector } from './geo'
import { pointAtS } from './route'
import { drawManeuver, drawPointer } from './arrows'

// Everything on the navigation screen that is drawn on the canvas.
// Text (distance, street, ETA) lives in TEXT widgets on top, see page/nav.js.

// Drawing cost on the watch is ~1 ms per shape, so everything here tries to
// draw as few shapes as possible: only what's on screen, no hidden casings,
// paint set once per style, joints only at real bends.
// Night-map palette. Widths are real-world metres, scaled with the zoom, so
// a 6-lane road looks wide and a lane looks narrow, and roads grow as the map
// zooms in at a turn. min = minimum width in px at 480 design width.
const BG = 0x1c232d
const ROUTE_BLUE = 0x2f80ff
const ROUTE_STYLE = {
  M: { color: ROUTE_BLUE, m: 10, min: 12 }, // main road
  F: { color: ROUTE_BLUE, m: 10, min: 12, casing: 0xffd60a }, // flyover: yellow edges
  S: { color: 0x6aaeff, m: 5, min: 9 }, // service road: thinner, lighter
  R: { color: ROUTE_BLUE, m: 7, min: 10 },
}
const DONE = { color: 0x6e7684, m: 5, min: 7 }
const MAX_W = 46

function seg(c, a, b, color, width) {
  c.drawLine({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color, line_width: width })
}

// visible map area, set by drawNav each frame
const view = { x0: 0, y0: 0, x1: 0, y1: 0 }

// true if the segment is certainly off screen (both ends past one edge)
function off(a, b) {
  return (a.x < view.x0 && b.x < view.x0) || (a.x > view.x1 && b.x > view.x1) || (a.y < view.y0 && b.y < view.y0) || (a.y > view.y1 && b.y > view.y1)
}

// sharp enough bend at b that a round joint is needed to hide the gap
function bends(a, b, c, k = 0.26) {
  const ux = b.x - a.x
  const uy = b.y - a.y
  const vx = c.x - b.x
  const vy = c.y - b.y
  const cross = ux * vy - uy * vx
  const dotp = ux * vx + uy * vy
  return Math.abs(cross) > k * Math.hypot(ux, uy) * Math.hypot(vx, vy) || dotp < 0
}

function dot(c, p, r, color) {
  c.drawCircle({ center_x: p.x, center_y: p.y, radius: Math.max(1, Math.round(r)), color })
}

// Draw route segments between distances [s0, s1] with per-class styling.
function widthOf(st, scale, px) {
  return Math.min(px(MAX_W), Math.max(px(st.min), Math.round(st.m * scale)))
}

function drawRoutePart(c, route, project, s0, s1, styleFor, px, scale) {
  const { xy, cum, cls } = route
  const start = pointAtS(route, s0)
  const pts = [{ p: project(start), c: cls[start.seg] || 'R' }]
  for (let i = start.seg + 1; i < xy.length && cum[i] < s1; i++) pts.push({ p: project(xy[i]), c: cls[i] || 'R' })
  const end = pointAtS(route, s1)
  pts.push({ p: project(end), c: cls[end.seg] || 'R' })
  const P = pts.map((q) => ({ x: Math.round(q.p.x), y: Math.round(q.p.y) }))

  let n = 0
  const pass = (casing) => {
    let paint = null
    for (let i = 1; i < P.length; i++) {
      if (off(P[i - 1], P[i])) continue
      const st = styleFor(pts[i - 1].c)
      const color = casing ? st.casing : st.color
      if (!color) continue
      const w = widthOf(st, scale, px) + (casing ? px(10) : 0)
      const key = color * 100 + w
      if (paint !== key) {
        c.setPaint({ color, line_width: w })
        paint = key
      }
      seg(c, P[i - 1], P[i], color, w)
      n++
      if (i + 1 < P.length && bends(P[i - 1], P[i], P[i + 1], 0.08)) dot(c, P[i], w / 2, color)
    }
  }
  pass(true)
  pass(false)
  return n
}

function drawRider(c, x, y, size) {
  dot(c, { x, y }, size * 1.9, 0xffffff)
  dot(c, { x, y }, size * 1.65, 0x1a73e8)
  c.drawPoly({
    data_array: [
      { x, y: Math.round(y - size * 1.2) },
      { x: Math.round(x + size * 0.9), y: Math.round(y + size * 0.9) },
      { x, y: Math.round(y + size * 0.4) },
      { x: Math.round(x - size * 0.9), y: Math.round(y + size * 0.9) },
    ],
    color: 0xffffff,
  })
}

// Surrounding roads (from the server's corridor around the route).
// cls: 0 major (trunk/primary), 1 secondary/tertiary, 2 minor, 3 service, 4 link
const ROAD_STYLE = [
  { color: 0xa08c5b, m: 11, min: 8 }, // highway: warm, like a paper map
  { color: 0x76808e, m: 8, min: 6 },
  { color: 0x58616e, m: 6, min: 4 },
  { color: 0x3f4753, m: 4, min: 3 },
  { color: 0x8c7b52, m: 7, min: 5 },
]
const FLYOVER = { color: 0xe0cc92, casing: 0x0e1218 }

// Areas: 0 water, 1 green, 2 campus/hospital, 3 built-up. Drawn first.
const AREA_COLOR = [0x1f5583, 0x21402f, 0x272a39, 0x222b37]
const AREA_ORDER = [3, 2, 1, 0]
const MIN_AREA_PX = 5
const CLAMP = 4000

// Clip a screen polygon to the visible map box (Sutherland-Hodgman). The
// watch fills the whole polygon, off-screen parts included, so a campus that
// extends 2 km past the edge cost ~40 ms before this.
function clipToView(pts) {
  const x0 = view.x0 - 2
  const x1 = view.x1 + 2
  const y0 = view.y0 - 2
  const y1 = view.y1 + 2
  let out = pts
  for (let e = 0; e < 4 && out.length > 2; e++) {
    const inp = out
    out = []
    for (let k = 0; k < inp.length; k++) {
      const a = inp[(k + inp.length - 1) % inp.length]
      const b = inp[k]
      const ina = e === 0 ? a.x >= x0 : e === 1 ? a.x <= x1 : e === 2 ? a.y >= y0 : a.y <= y1
      const inb = e === 0 ? b.x >= x0 : e === 1 ? b.x <= x1 : e === 2 ? b.y >= y0 : b.y <= y1
      if (ina !== inb) {
        let t
        let p
        if (e < 2) {
          const xe = e === 0 ? x0 : x1
          t = (xe - a.x) / (b.x - a.x)
          p = { x: xe, y: Math.round(a.y + t * (b.y - a.y)) }
        } else {
          const ye = e === 2 ? y0 : y1
          t = (ye - a.y) / (b.y - a.y)
          p = { x: Math.round(a.x + t * (b.x - a.x)), y: ye }
        }
        out.push(p)
      }
      if (inb) out.push(b)
    }
  }
  return out
}

function drawAreas(c, areas, project, center, radius) {
  if (!areas || !areas.length) return 0
  let n = 0
  const minx = center.x - radius
  const maxx = center.x + radius
  const miny = center.y - radius
  const maxy = center.y + radius
  for (const cls of AREA_ORDER) {
    for (const a of areas) {
      if (a.cls !== cls || a.maxx < minx || a.minx > maxx || a.maxy < miny || a.miny > maxy) continue
      const pts = []
      let sx0 = Infinity
      let sx1 = -Infinity
      let sy0 = Infinity
      let sy1 = -Infinity
      for (const p of a.pts) {
        const q = project(p)
        const x = Math.max(-CLAMP, Math.min(CLAMP, Math.round(q.x)))
        const y = Math.max(-CLAMP, Math.min(CLAMP, Math.round(q.y)))
        const prev = pts[pts.length - 1]
        if (prev && Math.abs(x - prev.x) + Math.abs(y - prev.y) < MIN_AREA_PX) continue
        pts.push({ x, y })
        if (x < sx0) sx0 = x
        if (x > sx1) sx1 = x
        if (y < sy0) sy0 = y
        if (y > sy1) sy1 = y
      }
      if (pts.length < 3 || sx1 < view.x0 || sx0 > view.x1 || sy1 < view.y0 || sy0 > view.y1) continue
      const clipped = clipToView(pts)
      if (clipped.length < 3) continue
      c.drawPoly({ data_array: clipped, color: AREA_COLOR[cls] })
      n++
    }
  }
  return n
}
const DRAW_ORDER = [3, 2, 1, 4, 0]

const MIN_SEG_PX = 7 // merge road points closer than this on screen

function drawRoads(c, roads, project, center, radius, px, scale) {
  if (!roads || !roads.length) return 0
  let n = 0
  const minx = center.x - radius
  const maxx = center.x + radius
  const miny = center.y - radius
  const maxy = center.y + radius
  const { cos, sin, cx, cy, rx, ry } = project.k
  const skipService = scale < 2 // service lanes are near-invisible zoomed out

  // one pass: cull, project (inlined), decimate, bucket by class
  const byCls = [[], [], [], [], []]
  const bridges = []
  for (let k = 0; k < roads.length; k++) {
    const r = roads[k]
    if (r.maxx < minx || r.minx > maxx || r.maxy < miny || r.miny > maxy) continue
    if (r.cls === 3 && skipService && !r.bridge) continue
    const pts = r.pts
    const last = pts.length - 1
    const P = []
    let px0 = 0
    let py0 = 0
    for (let i = 0; i <= last; i++) {
      const dx = pts[i].x - rx
      const dy = pts[i].y - ry
      const x = Math.round(cx + (dx * cos - dy * sin) * scale)
      const y = Math.round(cy - (dx * sin + dy * cos) * scale)
      if (P.length && i < last && Math.abs(x - px0) + Math.abs(y - py0) < MIN_SEG_PX) continue
      P.push({ x, y })
      px0 = x
      py0 = y
    }
    if (P.length < 2) continue
    if (r.bridge) bridges.push({ r, P })
    else byCls[r.cls].push(P)
  }

  const stroke = (P, color, width, joints) => {
    for (let i = 1; i < P.length; i++) {
      if (off(P[i - 1], P[i])) continue
      seg(c, P[i - 1], P[i], color, width)
      n++
      if (joints && i + 1 < P.length && bends(P[i - 1], P[i], P[i + 1], 0.1)) dot(c, P[i], width / 2, color)
    }
  }
  for (const cls of DRAW_ORDER) {
    const list = byCls[cls]
    if (!list.length) continue
    const st = ROAD_STYLE[cls]
    const w = widthOf(st, scale, px)
    c.setPaint({ color: st.color, line_width: w })
    // wide roads show notches at bends: round those joints
    for (const P of list) stroke(P, st.color, w, w >= px(10))
  }
  // flyovers on top of the roads under them, with a dark edge
  for (const [color, extra] of [[FLYOVER.casing, 6], [FLYOVER.color, 0]]) {
    for (const b of bridges) {
      const w = widthOf(ROAD_STYLE[b.r.cls], scale, px) + px(extra)
      c.setPaint({ color, line_width: w })
      stroke(b.P, color, w, true)
    }
  }
  return n
}

// filled rectangle as a polygon (drawRect doesn't fill on the device)
function box(c, x, y, w, h, color) {
  c.drawPoly({
    data_array: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    color,
  })
}

const BAR_M = 200
export const NEAR_M = 60

// opts: { W, H, px, panelH, cx, cy, route, roads, areas, nav, cam, rider }
//   nav: last result of createNav().update, cam: camera.step() result
// Time spent per phase of the last frame, in ms (shown in the footer):
// b background, a areas, r roads, t route, u rider/panel/arrow
export const prof = { b: 0, a: 0, r: 0, t: 0, u: 0 }

export function drawNav(c, { W, H, px, panelH, cx, cy, route, roads, areas, nav, cam, rider }) {
  let t0 = Date.now()
  const mark = (k) => {
    const t = Date.now()
    prof[k] = t - t0
    t0 = t
  }
  // no clear(): these two boxes (map now, panel at the end) cover the screen
  box(c, 0, panelH, W, H - panelH, BG)
  mark('b')

  const here = pointAtS(route, cam.s)
  // heading-up along the road; when off route, centre on the real position
  const center = nav.offRoute && rider ? rider : here
  const project = makeProjector({ cx, cy, scale: cam.scale, rider: center, headingDeg: cam.heading })
  // farthest visible screen corner from the rider, in metres
  const radius = Math.hypot(Math.max(cx, W - cx), Math.max(cy - panelH, H - cy)) / cam.scale
  view.x0 = 0
  view.x1 = W
  view.y0 = panelH
  view.y1 = H

  let lines = drawAreas(c, areas, project, center, radius)
  mark('a')
  lines += drawRoads(c, roads, project, center, radius, px, cam.scale)
  mark('r')

  const viewM = Math.min(1500, H / cam.scale)
  lines += drawRoutePart(c, route, project, Math.max(0, cam.s - viewM), cam.s, () => DONE, px, cam.scale)
  lines += drawRoutePart(c, route, project, cam.s, Math.min(route.total, cam.s + viewM * 1.5), (k) => ROUTE_STYLE[k] || ROUTE_STYLE.R, px, cam.scale)
  mark('t')

  // white ring where the next manoeuvre happens
  if (nav.next) {
    const m = project(pointAtS(route, nav.next.s))
    c.setPaint({ color: 0xffffff, line_width: px(4) })
    c.strokeCircle({ center_x: Math.round(m.x), center_y: Math.round(m.y), radius: px(13), color: 0xffffff })
  }

  // off route: line from you back to the nearest point of the route
  if (nav.offRoute && rider) {
    const back = project(pointAtS(route, nav.s))
    const me = project(rider)
    c.setPaint({ color: 0xff453a, line_width: px(4) })
    seg(c, { x: Math.round(me.x), y: Math.round(me.y) }, { x: Math.round(back.x), y: Math.round(back.y) }, 0xff453a, px(4))
  }

  // destination pin
  const endP = project(route.xy[route.xy.length - 1])
  if (endP.x > -20 && endP.x < W + 20 && endP.y > panelH && endP.y < H + 20) {
    const ex = Math.round(endP.x)
    const ey = Math.round(endP.y)
    dot(c, { x: ex, y: ey }, px(15), 0xffffff)
    dot(c, { x: ex, y: ey }, px(12), 0xea4335)
    dot(c, { x: ex, y: ey }, px(5), 0xffffff)
  }

  drawRider(c, cx, cy, px(15))

  // top panel with the manoeuvre arrow
  box(c, 0, 0, W, panelH, 0x000000)
  c.setPaint({ color: 0x2a2f36, line_width: 2 })
  c.drawLine({ x1: 0, y1: panelH, x2: W, y2: panelH, color: 0x2a2f36, line_width: 2 })
  if (nav.next) drawManeuver(c, cx - px(84), px(62), px(30), nav.offRoute ? 'UR' : nav.next.k, nav.offRoute ? 0xff453a : 0xffffff)

  // approach bar along the bottom of the panel: fills over the last 200 m
  if (nav.next && !nav.offRoute && !nav.arrived && cam.toNext < BAR_M) {
    const bw = px(180)
    const bx = Math.round(cx - bw / 2)
    const by = panelH - px(10)
    const f = 1 - cam.toNext / BAR_M
    box(c, bx, by, bw, px(6), 0x2a2f36)
    box(c, bx, by, Math.max(px(6), Math.round(bw * f)), px(6), cam.toNext < NEAR_M ? 0xffd60a : 0xffffff)
  }
  mark('u')
  return lines
}

// Map-only screen (no route): roads around you, heading-up, and an orange
// straight line + pointer towards the destination if there is one.
// cam: { x, y, heading, scale } in local metres; dest: local {x, y} or null
export function drawFree(c, { W, H, px, panelH, cx, cy, roads, areas, cam, dest }) {
  let t0 = Date.now()
  const mark = (k) => {
    const t = Date.now()
    prof[k] = t - t0
    t0 = t
  }
  box(c, 0, panelH, W, H - panelH, BG)
  mark('b')
  const center = { x: cam.x, y: cam.y }
  const project = makeProjector({ cx, cy, scale: cam.scale, rider: center, headingDeg: cam.heading })
  const radius = Math.hypot(Math.max(cx, W - cx), Math.max(cy - panelH, H - cy)) / cam.scale
  view.x0 = 0
  view.x1 = W
  view.y0 = panelH
  view.y1 = H
  let n = drawAreas(c, areas, project, center, radius)
  mark('a')
  n += drawRoads(c, roads, project, center, radius, px, cam.scale)
  mark('r')

  let rel = null
  if (dest) {
    const d = project(dest)
    const dx = d.x - cx
    const dy = d.y - cy
    const len = Math.hypot(dx, dy) || 1
    rel = (Math.atan2(dx, -dy) * 180) / Math.PI
    // dashed line towards the destination, up to the screen edge
    const reach = Math.min(len, W)
    c.setPaint({ color: 0xffb020, line_width: px(5) })
    for (let k = px(28); k < reach; k += px(34)) {
      const e = Math.min(reach, k + px(18))
      const a = { x: Math.round(cx + (dx * k) / len), y: Math.round(cy + (dy * k) / len) }
      const b = { x: Math.round(cx + (dx * e) / len), y: Math.round(cy + (dy * e) / len) }
      if (!off(a, b)) seg(c, a, b, 0xffb020, px(5))
    }
    if (d.x > -20 && d.x < W + 20 && d.y > panelH && d.y < H + 20) {
      const ex = Math.round(d.x)
      const ey = Math.round(d.y)
      dot(c, { x: ex, y: ey }, px(15), 0xffffff)
      dot(c, { x: ex, y: ey }, px(12), 0xea4335)
      dot(c, { x: ex, y: ey }, px(5), 0xffffff)
    }
  }
  mark('t')
  drawRider(c, cx, cy, px(15))
  box(c, 0, 0, W, panelH, 0x000000)
  c.setPaint({ color: 0x2a2f36, line_width: 2 })
  c.drawLine({ x1: 0, y1: panelH, x2: W, y2: panelH, color: 0x2a2f36, line_width: 2 })
  if (rel !== null) drawPointer(c, cx - px(84), px(62), px(26), rel)
  mark('u')
  return n
}
