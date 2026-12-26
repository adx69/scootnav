import * as hmUI from '@zos/ui'
import { px } from '@zos/utils'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { W, H, text, setText } from '../shared/ui'
import { COLORS } from '../shared/config'
import { makeProjector, formatDist } from '../shared/geo'
import * as haptics from '../shared/haptics'

// Synthetic GST-Road-like scene in local metres (x = east, y = north):
// a main road with a flyover in the middle, service roads on both sides,
// and a side street to the west. The demo route follows the LEFT service
// road (so you don't climb the flyover) and turns left into the side street.
const ROADS = [
  { cls: 'main', pts: [[0, -1200], [0, 1200]] },
  { cls: 'flyover', pts: [[0, -350], [0, 350]] },
  { cls: 'service', pts: [[-40, -1200], [-40, 1200]] },
  { cls: 'service', pts: [[40, -1200], [40, 1200]] },
  { cls: 'minor', pts: [[-40, 200], [-300, 220], [-700, 260]] },
  { cls: 'minor', pts: [[40, -500], [500, -520]] },
]
const ROUTE = [[-40, -900], [-40, 200], [-300, 220], [-700, 260]]
const TURN_AT_INDEX = 1 // route point where the left turn happens
const TURN = { side: 'L', text: 'Turn left', hint: 'Stay on left service road' }

const STYLE = {
  main: { color: 0x5f6368, width: 22 },
  flyover: { color: 0xbfc5cc, width: 26, outline: 0x202124 },
  service: { color: 0x3c4043, width: 9 },
  minor: { color: 0x4a4f55, width: 10 },
}

const SPEED_MS = 8.3 // ~30 km/h
const TICK_MS = 500
const SCALE = 0.42 // px per metre at design width
const PANEL_H = px(226)

Page(
  BasePage({
    state: { s: 0, headingUp: true, timer: null, cuesDone: {}, drawMs: [] },

    build() {
      setPageBrightTime({ brightTime: 10 * 60 * 1000 })

      this.routeLen = cumulative(ROUTE)
      this.turnS = this.routeLen[TURN_AT_INDEX]

      this.canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
      this.canvas.addEventListener(hmUI.event.CLICK_UP, () => {
        this.state.headingUp = !this.state.headingUp
        this.draw()
      })

      this.w = {
        dist: text({ y: px(100), h: px(56), text_size: px(48), text: '' }),
        instr: text({ y: px(154), h: px(36), text_size: px(30), text: '' }),
        hint: text({ y: px(190), h: px(30), text_size: px(22), color: COLORS.warn, text: '' }),
        eta: text({ y: H - px(116), h: px(34), text_size: px(28), text: '' }),
        perf: text({ y: H - px(82), h: px(28), text_size: px(20), color: COLORS.dim, text: '' }),
      }

      this.draw()
      this.state.timer = setInterval(() => this.tick(), TICK_MS)
    },

    tick() {
      const s = this.state
      s.s += SPEED_MS * (TICK_MS / 1000)
      const total = this.routeLen[this.routeLen.length - 1]
      if (s.s >= total) {
        s.s = 0
        s.cuesDone = {}
        haptics.arrive()
      }
      this.cues()
      this.draw()
    },

    cues() {
      const toTurn = this.turnS - this.state.s
      const done = this.state.cuesDone
      const fire = (key, stage) => {
        if (!done[key]) {
          done[key] = true
          haptics.cue(TURN.side, stage)
        }
      }
      if (toTurn <= 300 && toTurn > 100) fire('p', 'prepare')
      else if (toTurn <= 100 && toTurn > 15) fire('s', 'soon')
      else if (toTurn <= 15 && toTurn > -10) fire('n', 'now')
    },

    draw() {
      const t0 = Date.now()
      const c = this.canvas
      const { pos, heading } = pointAt(ROUTE, this.routeLen, this.state.s)
      const cy = Math.round(H * 0.72)
      const project = makeProjector({
        cx: W / 2,
        cy,
        scale: px(SCALE * 100) / 100,
        rider: pos,
        headingDeg: this.state.headingUp ? heading : 0,
      })

      c.clear({ x: 0, y: 0, w: W, h: H })

      // roads: casing pass for flyovers, then fills
      for (const r of ROADS) {
        const st = STYLE[r.cls]
        if (st.outline) polyline(c, r.pts.map(toPt).map(project), st.outline, px(st.width + 8))
      }
      for (const r of ROADS) {
        const st = STYLE[r.cls]
        polyline(c, r.pts.map(toPt).map(project), st.color, px(st.width))
      }

      // remaining route
      const ahead = routeFrom(ROUTE, this.routeLen, this.state.s)
      polyline(c, ahead.map(project), COLORS.accent, px(12))

      // rider
      const rider = this.state.headingUp ? 0 : heading
      drawRider(c, W / 2, cy, px(18), rider)

      // nav panel: black backdrop so map lines don't run under the text
      c.drawRect({ x: 0, y: 0, w: W, h: PANEL_H, color: 0x000000 })
      c.setPaint({ color: 0x2a2f36, line_width: 2 })
      c.drawLine({ x1: 0, y1: PANEL_H, x2: W, y2: PANEL_H, color: 0x2a2f36 })

      const toTurn = this.turnS - this.state.s
      const upcoming = toTurn > -10
      drawTurnArrow(c, W / 2, px(62), px(30), upcoming ? TURN.side : 'S')

      setText(this.w.dist, upcoming ? formatDist(toTurn) : '')
      setText(this.w.instr, upcoming ? TURN.text : 'Continue')
      setText(this.w.hint, upcoming ? TURN.hint : '')
      const left = this.routeLen[this.routeLen.length - 1] - this.state.s
      setText(this.w.eta, `${formatDist(left)} · ${Math.ceil(left / SPEED_MS / 60)} min`)

      const ms = Date.now() - t0
      const d = this.state.drawMs
      d.push(ms)
      if (d.length > 10) d.shift()
      const avg = d.reduce((a, b) => a + b, 0) / d.length
      setText(this.w.perf, `${avg.toFixed(0)} ms · ${this.state.headingUp ? 'heading-up' : 'north-up'}`)
    },

    onDestroy() {
      if (this.state.timer) clearInterval(this.state.timer)
      haptics.cancel()
      resetPageBrightTime()
    },
  }),
)

const toPt = ([x, y]) => ({ x, y })

function polyline(c, pts, color, width) {
  const lw = Math.max(1, Math.round(width))
  c.setPaint({ color, line_width: lw })
  for (let i = 1; i < pts.length; i++) {
    c.drawLine({
      x1: Math.round(pts[i - 1].x),
      y1: Math.round(pts[i - 1].y),
      x2: Math.round(pts[i].x),
      y2: Math.round(pts[i].y),
      color,
      line_width: lw,
    })
  }
  // round the joints so thick lines don't look broken
  if (width > 6) {
    for (const p of pts) {
      c.drawCircle({ center_x: Math.round(p.x), center_y: Math.round(p.y), radius: Math.round(width / 2), color })
    }
  }
}

function cumulative(route) {
  const out = [0]
  for (let i = 1; i < route.length; i++) {
    const [x0, y0] = route[i - 1]
    const [x1, y1] = route[i]
    out.push(out[i - 1] + Math.hypot(x1 - x0, y1 - y0))
  }
  return out
}

function pointAt(route, cum, s) {
  for (let i = 1; i < route.length; i++) {
    if (s <= cum[i] || i === route.length - 1) {
      const [x0, y0] = route[i - 1]
      const [x1, y1] = route[i]
      const seg = cum[i] - cum[i - 1] || 1
      const f = Math.min(1, Math.max(0, (s - cum[i - 1]) / seg))
      const heading = ((Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI + 360) % 360
      return { pos: { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f }, heading }
    }
  }
  return { pos: toPt(route[0]), heading: 0 }
}

function routeFrom(route, cum, s) {
  const { pos } = pointAt(route, cum, s)
  const pts = [pos]
  for (let i = 1; i < route.length; i++) if (cum[i] > s) pts.push(toPt(route[i]))
  return pts
}

function rotate(x, y, deg) {
  const r = (deg * Math.PI) / 180
  return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) }
}

// Chevron pointing in the rider's direction (deg clockwise from screen-up).
function drawRider(c, cx, cy, size, deg) {
  const pts = [
    [0, -size * 1.3],
    [size, size],
    [0, size * 0.45],
    [-size, size],
  ].map(([x, y]) => {
    const p = rotate(x, y, deg)
    return { x: Math.round(cx + p.x), y: Math.round(cy + p.y) }
  })
  c.drawCircle({ center_x: cx, center_y: cy, radius: Math.round(size * 1.9), color: 0xffffff })
  c.drawCircle({ center_x: cx, center_y: cy, radius: Math.round(size * 1.65), color: 0x1a73e8 })
  c.drawPoly({ data_array: pts, color: 0xffffff })
}

// Big L / R / straight arrow: vertical shaft, then a bend and a head.
function drawTurnArrow(c, cx, cy, size, side) {
  const lw = Math.round(size * 0.32)
  const col = 0xffffff
  const dir = side === 'L' ? -1 : side === 'R' ? 1 : 0
  const baseY = cy + size
  const bendY = cy - size * 0.1
  c.setPaint({ color: col, line_width: lw })
  c.drawLine({ x1: cx, y1: baseY, x2: cx, y2: bendY, color: col, line_width: lw })
  if (dir === 0) {
    c.drawPoly({ data_array: [{ x: cx, y: cy - size }, { x: cx + size * 0.5, y: bendY }, { x: cx - size * 0.5, y: bendY }].map(r), color: col })
    return
  }
  const tipX = cx + dir * size
  c.drawLine({ x1: cx, y1: bendY, x2: tipX - dir * size * 0.35, y2: bendY, color: col, line_width: lw })
  c.drawCircle({ center_x: cx, center_y: Math.round(bendY), radius: Math.round(lw / 2), color: col })
  c.drawPoly({
    data_array: [
      { x: tipX, y: bendY },
      { x: tipX - dir * size * 0.5, y: bendY - size * 0.45 },
      { x: tipX - dir * size * 0.5, y: bendY + size * 0.45 },
    ].map(r),
    color: col,
  })
}

const r = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) })
