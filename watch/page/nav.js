import * as hmUI from '@zos/ui'
import { replace } from '@zos/router'
import { px } from '@zos/utils'
import { setPageBrightTime, resetPageBrightTime, setWakeUpRelaunch } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { httpRequest } from '../shared/http'
import { W, H, text, setText, setColor } from '../shared/ui'
import { COLORS, SERVER, API_KEY } from '../shared/config'
import { formatDist } from '../shared/geo'
import { prepareRoute } from '../shared/route'
import { createNav } from '../shared/nav'
import { drawNav, NEAR_M, prof } from '../shared/navdraw'
import { createCamera } from '../shared/camera'
import { decodeRoads, decodeAreas } from '../shared/roads'
import { createTileLayer } from '../shared/tiles'
import { createGpsSource, createSimSource } from '../shared/position'
import { simStartFor } from '../shared/places'
import { setLastPos } from '../shared/dests'
import { saveActive, loadActive, clearActive } from '../shared/active'
import * as haptics from '../shared/haptics'
import demoRoute from '../shared/demoRoute'
import demoRoads from '../shared/demoRoads'

// compact top panel: arrow beside the distance, so the map gets ~2/3 of the screen
const PANEL_H = px(156)
const RIDER_Y = 0.75
// redraw pacing: after each frame leave the watch FRAME_GAP_MS to breathe,
// within these bounds
const FRAME_MIN_MS = 100
const FRAME_MAX_MS = 400
const FRAME_GAP_MS = 70
const REROUTE_EVERY_MS = 15000

// params (JSON): { mode: 'gps' | 'sim', demo?: true, resume?: true, dest?: { name, lat, lon } }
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
      this.mode = o.demo ? 'sim' : o.mode || 'gps'
      this.dest = o.dest || { name: 'Guduvanchery' }
      this.lastReroute = 0

      setPageBrightTime({ brightTime: 60 * 60 * 1000 })
      setWakeUpRelaunch({ relaunch: true })

      this.canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
      this.canvas.addEventListener(hmUI.event.CLICK_UP, () => this.onTap())

      const side = px(48)
      this.w = {
        // distance sits right of the arrow (arrow drawn on the canvas at x ≈ centre - 80)
        dist: text({ x: Math.round(W / 2) - px(48), w: px(210), y: px(36), h: px(52), text_size: px(42), text: '', align_h: hmUI.align.LEFT }),
        instr: text({ x: side, w: W - 2 * side, y: px(88), h: px(30), text_size: px(23), text: '', ellipsis: true }),
        hint: text({ x: side, w: W - 2 * side, y: px(116), h: px(24), text_size: px(18), color: COLORS.warn, text: '', ellipsis: true }),
        eta: text({ y: H - px(68), h: px(30), text_size: px(24), text: '' }),
        foot: text({ y: H - px(40), h: px(22), text_size: px(16), color: COLORS.dim, text: '' }),
      }
      this.cam = createCamera()
      this.tiles = createTileLayer()
      this.shown = {}
      this.nextDelay = 250
      this.loop = () => {
        this.frame()
        this.frameTimer = setTimeout(this.loop, this.nextDelay)
      }
      this.frameTimer = setTimeout(this.loop, this.nextDelay)

      const resumed = o.resume ? loadActive() : null
      if (resumed) {
        // continue a saved ride: no network needed
        this.mode = resumed.mode || 'gps'
        this.dest = resumed.dest
        this.startedAt = resumed.startedAt
        this.status('Resuming…', this.dest.name)
        if (this.mode === 'gps') this.source = createGpsSource((fix) => this.onFix(fix))
        this.startRoute(resumed.packet, resumed.roads)
      } else if (o.demo) {
        this.startRoute(demoRoute, demoRoads)
      } else if (this.mode === 'sim') {
        const from = simStartFor(this.dest)
        this.status('Routing…', `sim from ${from.name}`)
        this.fetchRoute(from, this.dest)
          .then((packet) => this.startRoute(packet))
          .catch((e) => this.status('No route', errText(e), true))
      } else {
        this.status('Waiting for GPS…', this.dest.name)
        this.source = createGpsSource((fix) => this.onFix(fix))
      }
    },

    // ---- route ------------------------------------------------------------

    async fetchRoute(from, to) {
      const res = await httpRequest(this, {
        method: 'POST',
        url: SERVER + '/route',
        headers: { 'x-api-key': API_KEY, 'content-type': 'application/json' },
        body: { from: { lat: from.lat, lon: from.lon }, to: { lat: to.lat, lon: to.lon } },
        timeout: 30000,
      })
      const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
      if (res.status !== 200) throw new Error((body && body.error) || `server ${res.status}`)
      return body
    },

    startRoute(packet, roadsPacket) {
      if (!this.opts.demo) {
        this.ride = { dest: this.dest, mode: this.mode, packet, roads: roadsPacket || null, startedAt: this.startedAt || Date.now() }
        this.startedAt = this.ride.startedAt
        saveActive(this.ride)
      }
      this.navStart = this.navStart || Date.now()
      this.route = prepareRoute(packet)
      this.nav = createNav(this.route)
      this.roads = roadsPacket ? decodeRoads(roadsPacket, this.route) : []
      this.areas = roadsPacket ? decodeAreas(roadsPacket, this.route) : []
      this.cam = createCamera()
      if (!roadsPacket && packet.id) this.loadRoads(packet.id)
      if (this.mode === 'sim' && !this.source) {
        this.source = createSimSource(this.route, (fix) => this.onFix(fix))
      }
      this.onNavState(this.nav.update(this.lastFix || this.route.fromLocal(this.route.xy[0])))
    },

    // roads around the route come in a second request so the route shows first
    loadRoads(id) {
      const route = this.route
      httpRequest(this, {
        method: 'GET',
        url: `${SERVER}/roads?id=${encodeURIComponent(id)}`,
        headers: { 'x-api-key': API_KEY },
        timeout: 30000,
      })
        .then((res) => {
          const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
          if (res.status === 200 && this.route === route) {
            this.roads = decodeRoads(body, route)
            this.areas = decodeAreas(body, route)
            if (this.ride) {
              this.ride.roads = body
              saveActive(this.ride)
            }
          }
        })
        .catch(() => {})
    },

    reroute(fix) {
      const now = Date.now()
      if (this.rerouting || now - this.lastReroute < REROUTE_EVERY_MS) return
      this.rerouting = true
      this.lastReroute = now
      this.fetchRoute(fix, this.dest)
        .then((packet) => {
          this.noNet = false
          this.startRoute(packet)
        })
        .catch(() => {
          this.noNet = true
        })
        .finally(() => {
          this.rerouting = false
        })
    },

    // ---- position ---------------------------------------------------------

    onFix(fix) {
      this.lastFix = fix
      // remember where you are (real GPS only) so search can rank nearby first
      if (this.mode === 'gps' && fix.lat && Date.now() - (this.posSavedAt || 0) > 60000) {
        this.posSavedAt = Date.now()
        setLastPos(fix)
      }
      // downloaded map tiles around you (no-op if none are downloaded)
      if (this.route && fix.lat) this.tiles.update(fix.lat, fix.lon, this.route)
      if (!this.nav) {
        // GPS mode: first fix -> ask the server for a route from here
        if (this.mode === 'gps' && !this.requesting) {
          this.requesting = true
          this.status('Routing…', this.dest.name)
          this.fetchRoute(fix, this.dest)
            .then((packet) => this.startRoute(packet))
            .catch((e) => {
              // no network / no route: show the map with a pointer instead
              replace({ url: 'page/free', params: JSON.stringify({ dest: this.dest, reason: `No route: ${errText(e)}` }) })
            })
        }
        return
      }
      const st = this.nav.update(fix)
      if (st.cue) {
        if (st.cue.type === 'arrive') haptics.arrive()
        else haptics.cue(st.cue.side, st.cue.stage)
      }
      if (st.offRoute && this.mode === 'gps') this.reroute(fix)
      this.onNavState(st)
    },

    onNavState(st) {
      st.t = Date.now()
      st.speed = (this.lastFix && this.lastFix.speed) || 0
      this.lastState = st
      // the frame loop picks it up; draw at once only for the very first state
      if (!this.drawnOnce) {
        this.drawnOnce = true
        this.frame()
      }
    },

    onTap() {
      if (this.source && this.source.kind === 'sim') {
        this.source.toggleSpeed()
        this.frame()
      }
    },

    // ---- screen -----------------------------------------------------------

    status(title, detail, bad) {
      this.put('dist', '')
      this.put('instr', title)
      this.instrColor(bad ? COLORS.bad : COLORS.text)
      this.put('hint', detail || '')
    },

    distColor(color) {
      if (this.shownDistColor !== color) {
        this.shownDistColor = color
        setColor(this.w.dist, color)
      }
    },

    instrColor(color) {
      if (this.shownColor !== color) {
        this.shownColor = color
        setColor(this.w.instr, color)
      }
    },

    // Only touch a text widget when its value changes (setProperty isn't free).
    put(key, value) {
      if (this.shown[key] !== value) {
        this.shown[key] = value
        setText(this.w[key], value)
      }
    },

    frame() {
      const st = this.lastState
      if (!st || !this.route) return
      const t0 = Date.now()
      const cy = Math.round(H * RIDER_Y)
      const cam = this.cam.step(this.route, st, t0, cy - PANEL_H - px(8))
      const rider = this.lastFix && this.lastFix.lat ? this.route.toLocal(this.lastFix) : null
      // downloaded tiles cover more than the route corridor, so prefer them
      const fromPack = this.tiles.coversHere
      const roads = fromPack ? this.tiles.roads : this.roads
      const areas = fromPack ? this.tiles.areas : this.areas
      drawNav(this.canvas, { W, H, px, panelH: PANEL_H, cx: Math.round(W / 2), cy, route: this.route, roads, areas, nav: st, cam, rider })
      const drawMs = Date.now() - t0
      // the timer starts after this frame, so it only needs the gap (and a floor
      // so fast frames don't run more often than every FRAME_MIN_MS)
      this.nextDelay = Math.min(FRAME_MAX_MS, Math.max(FRAME_GAP_MS, FRAME_MIN_MS - drawMs))

      if (st.arrived) {
        if (!this.summary) {
          // trip summary, once: distance, time, average speed
          const mins = Math.max(1, Math.round((Date.now() - (this.startedAt || this.navStart)) / 60000))
          const km = this.route.total / 1000
          this.summary = `${km.toFixed(1)} km · ${mins} min · avg ${Math.round(km / (mins / 60))} km/h`
          clearActive()
        }
        this.instrColor(COLORS.text)
        this.distColor(COLORS.ok)
        this.put('dist', 'Arrived')
        this.put('instr', this.dest.name || '')
        this.put('hint', this.summary)
      } else if (st.offRoute) {
        this.instrColor(COLORS.bad)
        this.distColor(COLORS.bad)
        this.put('dist', 'Off route')
        this.put('instr', this.mode === 'sim' ? 'Off route' : this.rerouting ? 'Rerouting…' : this.noNet ? 'No network' : 'Rerouting soon')
        this.put('hint', `${formatDist(st.offBy || 0)} from the blue line`)
      } else {
        this.instrColor(COLORS.text)
        const n = st.next
        this.distColor(cam.toNext < NEAR_M ? 0xffd60a : COLORS.text)
        this.put('dist', formatDist(cam.toNext))
        this.put('instr', n.street ? `${n.text} · ${n.street}` : n.text)
        const then = st.after && cam.toNext < 250 && st.after.s - n.s < 150 ? `then ${st.after.text.toLowerCase()}` : ''
        this.put('hint', n.hint || then)
      }

      const secsLeft = this.route.total > 0 ? (this.route.packet.time * cam.remaining) / this.route.total : 0
      const eta = new Date(Date.now() + secsLeft * 1000)
      const hh = String(eta.getHours()).padStart(2, '0')
      const mm = String(eta.getMinutes()).padStart(2, '0')
      this.put('eta', `${formatDist(cam.remaining)} · ${Math.max(1, Math.round(secsLeft / 60))} min · ${hh}:${mm}`)

      // timing breakdown while we tune drawing speed
      const simTag = this.source && this.source.kind === 'sim' ? `×${this.source.factor} ` : ''
      this.put('foot', `${simTag}${fromPack ? 'off ' : ''}${drawMs}ms b${prof.b} a${prof.a} r${prof.r} t${prof.t} u${prof.u}`)
    },

    onDestroy() {
      if (this.frameTimer) clearTimeout(this.frameTimer)
      this.loop = () => {}
      if (this.source) this.source.stop()
      haptics.cancel()
      resetPageBrightTime()
      setWakeUpRelaunch({ relaunch: false })
    },
  }),
)

function errText(e) {
  const m = e && e.message ? e.message : String(e)
  return m.length > 40 ? m.slice(0, 40) + '…' : m
}
