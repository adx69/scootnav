import { px } from '@zos/utils'
import { BasePage } from '@zeppos/zml/base-page'
import { httpRequest } from '../shared/http'
import { text, button, setText, setColor } from '../shared/ui'
import { COLORS, SERVER, API_KEY, TEST_FROM, TEST_TO, APP_VERSION } from '../shared/config'
import { formatDist } from '../shared/geo'

// Checks the whole chain: watch -> Bluetooth -> Zepp app on iPhone -> your
// server -> Valhalla, and how long / how big a real route reply is.
Page(
  BasePage({
    build() {
      this.status = text({ y: px(50), h: px(44), text: 'Server test', color: COLORS.accent })
      this.out = text({ x: px(40), w: px(400), y: px(100), h: px(180), text_size: px(20), text: '' })
      button({ y: px(290), label: 'Health', onClick: () => this.health() })
      button({ y: px(376), label: 'Test route', onClick: () => this.route() })
      this.ver = text({ y: px(24), h: px(24), text_size: px(16), color: COLORS.dim, text: `watch ${APP_VERSION} · phone …` })
      // ask the phone side for its version. The iOS Zepp app keeps the phone
      // code from the first install of an appId, so it can lag the watch.
      this.messaging
        .request({ method: 'PING' }, { timeout: 8000 })
        .then((r) => {
          const pv = (r && r.v) || 'old'
          setText(this.ver, `watch ${APP_VERSION} · phone ${pv}`)
          setColor(this.ver, pv === 'old' ? COLORS.bad : COLORS.ok)
        })
        .catch((e) => {
          setText(this.ver, `watch ${APP_VERSION} · phone: ${String((e && (e.message || e.reason)) || e).slice(0, 24)}`)
          setColor(this.ver, COLORS.bad)
        })
    },

    // not named call(): zml's BasePage overwrites call/request/httpRequest
    async api(path, opts = {}) {
      const t0 = Date.now()
      const res = await httpRequest(this, {
        method: opts.method || 'GET',
        url: SERVER + path,
        headers: { 'x-api-key': API_KEY, 'content-type': 'application/json' },
        body: opts.body,
        timeout: 30000,
      })
      const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
      return { status: res.status, body, via: res.via, ms: Date.now() - t0, bytes: JSON.stringify(body || '').length }
    },

    show(ok, title, detail) {
      setText(this.status, title)
      setColor(this.status, ok ? COLORS.ok : COLORS.bad)
      setText(this.out, detail)
    },

    async health() {
      setText(this.status, 'Checking…')
      try {
        const r = await this.api('/health')
        this.show(r.status === 200, `Health ${r.status}`, `${r.ms} ms round trip (${r.via})\nvalhalla: ${r.body && r.body.valhalla}`)
      } catch (e) {
        this.show(false, 'Failed', String(e && e.message ? e.message : e) + '\n' + String((e && e.stack) || '').slice(0, 140))
      }
    },

    async route() {
      setText(this.status, 'Routing…')
      try {
        const r = await this.api('/route', { method: 'POST', body: { from: TEST_FROM, to: TEST_TO } })
        if (r.status !== 200) return this.show(false, `Route ${r.status}`, JSON.stringify(r.body).slice(0, 120))
        const b = r.body
        const first = (b.steps || []).slice(1, 3).map((s) => `${s.k} ${s.text}`).join('\n')
        this.show(
          true,
          `${formatDist(b.dist)} · ${Math.round(b.time / 60)} min`,
          `${b.steps.length} steps · ${b.pts.length} pts\n${(r.bytes / 1024).toFixed(1)} KB · ${r.ms} ms\n${first}`,
        )
      } catch (e) {
        this.show(false, 'Failed', String(e && e.message ? e.message : e) + '\n' + String((e && e.stack) || '').slice(0, 140))
      }
    },
  }),
)
