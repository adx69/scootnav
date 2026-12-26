import * as hmUI from '@zos/ui'
import { px } from '@zos/utils'
import { setPageBrightTime, resetPageBrightTime, setWakeUpRelaunch } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { W, H, text, setText, setColor } from '../shared/ui'
import { COLORS } from '../shared/config'
import { formatDist, toLocal, distanceM } from '../shared/geo'
import { prepareRoute } from '../shared/route'
import { drawFree, prof } from '../shared/navdraw'
import { decodeRoads, decodeAreas } from '../shared/roads'
import { createTileLayer } from '../shared/tiles'
import { createGpsSource, createSimSource } from '../shared/position'
import { setLastPos } from '../shared/dests'
import demoRoute from '../shared/demoRoute'
import demoRoads from '../shared/demoRoads'

const PANEL_H = px(156)
const RIDER_Y = 0.75
const FRAME_MIN_MS = 100
const FRAME_MAX_MS = 400
const FRAME_GAP_MS = 70
const ARRIVE_M = 30

// easing tuned for ~333 ms frames, scaled to the real frame time
function ease(a, dtMs) {
  const k = Math.min(3, Math.max(0.2, dtMs / 333))
  return 1 - Math.pow(1 - a, k)
}
const angleDelta = (from, to) => ((to - from + 540) % 360) - 180

// Map without a route: the roads around you (downloaded tiles), heading-up,
// and a pointer + straight-line distance to the destination if one is set.
// Used when there's no network to get a route, and from Home → Map.
// params (JSON): { dest?: { name, lat, lon }, reason?: string, demo?: true }
Page(
  BasePage({
    onInit(params) {
      try {
        this.opts = typeof params === 'string' ? JSON.parse(params) : params || {}
      } catch (e) {
        this.opts = {}
      }
    },

    build() {
      const o = this.opts || {}
      this.dest = o.dest && o.dest.lat !== undefined ? o.dest : null
      setPageBrightTime({ brightTime: 60 * 60 * 1000 })
      setWakeUpRelaunch({ relaunch: true })

      this.canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
      this.canvas.addEventListener(hmUI.event.CLICK_UP, () => {
        if (this.source && this.source.kind === 'sim') this.source.toggleSpeed()
      })
      const side = px(48)
      this.w = {
        dist: text({ x: Math.round(W / 2) - px(48), w: px(210), y: px(36), h: px(52), text_size: px(42), text: '', align_h: hmUI.align.LEFT }),
        instr: text({ x: side, w: W - 2 * side, y: px(88), h: px(30), text_size: px(23), text: '', ellipsis: true }),
        hint: text({ x: side, w: W - 2 * side, y: px(116), h: px(24), text_size: px(18), color: COLORS.warn, text: '', ellipsis: true }),
        eta: text({ y: H - px(68), h: px(30), text_size: px(24), text: '' }),
        foot: text({ y: H - px(40), h: px(22), text_size: px(16), color: COLORS.dim, text: '' }),
      }
      this.shown = {}
      this.tiles = createTileLayer()
      this.cam = { x: null, y: null, heading: 0, scale: null, lastNow: null }

      if (this.dest) {
        this.put('instr', `To ${this.dest.name || 'destination'}`)
        this.put('hint', o.reason || 'Straight line · no route')
      } else {
        this.put('instr', 'Map')
        this.put('hint', this.tiles.available ? '' : 'No offline maps downloaded')
      }

      if (o.demo) {
        // indoor test: ride the demo route, show it as map-only
        const route = prepareRoute(demoRoute)
        this.frameRef = route
        this.roads = decodeRoads(demoRoads, route)
        this.areas = decodeAreas(demoRoads, route)
        this.source = createSimSource(route, (fix) => this.onFix(fix))
      } else {
        this.roads = []
        this.areas = []
        this.put('dist', '')
        this.put('eta', 'Waiting for GPS…')
        this.source = createGpsSource((fix) => this.onFix(fix))
      }

      this.nextDelay = 250
      this.loop = () => {
        this.frame()
        this.frameTimer = setTimeout(this.loop, this.nextDelay)
      }
      this.frameTimer = setTimeout(this.loop, this.nextDelay)
    },

    onFix(fix) {
      if (!this.frameRef) this.frameRef = { origin: { lat: fix.lat, lon: fix.lon } } // local metres around the first fix
      const p = toLocal(this.frameRef.origin, fix)
      this.fix = { ...p, lat: fix.lat, lon: fix.lon, heading: fix.heading, speed: fix.speed || 0, t: Date.now() }
      this.tiles.update(fix.lat, fix.lon, this.frameRef)
      if (this.source.kind === 'gps' && Date.now() - (this.posSavedAt || 0) > 60000) {
        this.posSavedAt = Date.now()
        setLastPos(fix)
      }
    },

    stepCam(now, mapPx) {
      const f = this.fix
      const cam = this.cam
      const frameMs = cam.lastNow === null ? 333 : Math.max(1, now - cam.lastNow)
      cam.lastNow = now
      // dead-reckon up to 1.5 s past the last fix
      const dt = Math.min(1.5, Math.max(0, (now - f.t) / 1000))
      const hRad = ((f.heading || cam.heading) * Math.PI) / 180
      const tx = f.x + Math.sin(hRad) * f.speed * dt
      const ty = f.y + Math.cos(hRad) * f.speed * dt
      if (cam.x === null) {
        cam.x = tx
        cam.y = ty
      } else {
        cam.x += (tx - cam.x) * ease(0.6, frameMs)
        cam.y += (ty - cam.y) * ease(0.6, frameMs)
      }
      if (f.heading !== null && f.heading !== undefined && f.speed > 1) {
        cam.heading = (cam.heading + angleDelta(cam.heading, f.heading) * ease(0.35, frameMs) + 360) % 360
      }
      const ahead = Math.min(350, Math.max(120, f.speed * 10))
      const target = mapPx / ahead
      cam.scale = cam.scale === null ? target : cam.scale + (target - cam.scale) * ease(0.3, frameMs)
    },

    frame() {
      if (!this.fix) return
      const t0 = Date.now()
      const cy = Math.round(H * RIDER_Y)
      this.stepCam(t0, cy - PANEL_H - px(8))
      const fromPack = this.tiles.coversHere
      const roads = fromPack ? this.tiles.roads : this.roads
      const areas = fromPack ? this.tiles.areas : this.areas
      const dest = this.dest ? toLocal(this.frameRef.origin, this.dest) : null
      drawFree(this.canvas, { W, H, px, panelH: PANEL_H, cx: Math.round(W / 2), cy, roads, areas, cam: this.cam, dest })
      const drawMs = Date.now() - t0
      this.nextDelay = Math.min(FRAME_MAX_MS, Math.max(FRAME_GAP_MS, FRAME_MIN_MS - drawMs))

      if (this.dest) {
        const d = distanceM(this.fix, this.dest)
        if (d < ARRIVE_M) {
          this.put('dist', 'Arrived')
          setColor(this.w.dist, COLORS.ok)
        } else {
          this.put('dist', formatDist(d))
        }
      }
      const kmh = Math.round(this.fix.speed * 3.6)
      const mapNote = fromPack || roads.length ? '' : ' · no map here'
      this.put('eta', `${kmh} km/h${mapNote}`)
      const simTag = this.source && this.source.kind === 'sim' ? `×${this.source.factor} ` : ''
      this.put('foot', `${simTag}${fromPack ? 'off ' : ''}${drawMs}ms b${prof.b} a${prof.a} r${prof.r} t${prof.t} u${prof.u}`)
    },

    put(key, value) {
      if (this.shown[key] !== value) {
        this.shown[key] = value
        setText(this.w[key], value)
      }
    },

    onDestroy() {
      if (this.frameTimer) clearTimeout(this.frameTimer)
      this.loop = () => {}
      if (this.source) this.source.stop()
      resetPageBrightTime()
      setWakeUpRelaunch({ relaunch: false })
    },
  }),
)
