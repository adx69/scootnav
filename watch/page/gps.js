import { px } from '@zos/utils'
import { Geolocation } from '@zos/sensor'
import { setPageBrightTime, resetPageBrightTime, setWakeUpRelaunch } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { text, setText, setColor } from '../shared/ui'
import { COLORS } from '../shared/config'
import { distanceM, bearingDeg } from '../shared/geo'

// Checks: time to first fix, how often fixes arrive, and whether speed/heading
// computed from consecutive fixes are stable enough for a scooty.
Page(
  BasePage({
    state: { gps: null, startedAt: 0, last: null, fixes: 0, intervals: [] },

    build() {
      setPageBrightTime({ brightTime: 10 * 60 * 1000 })
      setWakeUpRelaunch({ relaunch: true })

      this.w = {
        status: text({ y: px(60), text: 'Searching GPS…', color: COLORS.warn }),
        pos: text({ y: px(120), h: px(90), text_size: px(28), text: '' }),
        speed: text({ y: px(215), h: px(70), text_size: px(56), text: '— km/h' }),
        meta: text({ y: px(295), h: px(110), text_size: px(24), color: COLORS.dim, text: '' }),
      }

      const gps = new Geolocation()
      this.state.gps = gps
      this.state.startedAt = Date.now()
      this.onFix = () => this.handleFix()
      gps.onChange(this.onFix)
      gps.start()
    },

    handleFix() {
      const { gps } = this.state
      if (gps.getStatus() !== 'A') return

      const now = Date.now()
      const p = { lat: gps.getLatitude(), lon: gps.getLongitude(), t: now }
      const s = this.state
      s.fixes++

      if (s.fixes === 1) {
        const ttff = ((now - s.startedAt) / 1000).toFixed(0)
        setText(this.w.status, `GPS fix in ${ttff}s`)
        setColor(this.w.status, COLORS.ok)
      }

      let speedKmh = null
      let heading = null
      if (s.last) {
        const dt = (now - s.last.t) / 1000
        s.intervals.push(dt)
        if (s.intervals.length > 20) s.intervals.shift()
        const d = distanceM(s.last, p)
        if (dt > 0) speedKmh = (d / dt) * 3.6
        if (d > 3) heading = bearingDeg(s.last, p)
      }
      s.last = p

      setText(this.w.pos, `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`)
      if (speedKmh !== null) setText(this.w.speed, `${speedKmh.toFixed(0)} km/h`)

      const avg = s.intervals.length
        ? s.intervals.reduce((a, b) => a + b, 0) / s.intervals.length
        : 0
      setText(
        this.w.meta,
        `fixes ${s.fixes} · every ${avg.toFixed(1)}s` +
          (heading !== null ? `\nheading ${heading.toFixed(0)}°` : ''),
      )
    },

    onDestroy() {
      const { gps } = this.state
      if (gps) {
        gps.offChange(this.onFix)
        gps.stop()
      }
      resetPageBrightTime()
      setWakeUpRelaunch({ relaunch: false })
    },
  }),
)

