import * as hmUI from '@zos/ui'
import { push } from '@zos/router'
import { px } from '@zos/utils'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { LocalStorage } from '@zos/storage'
import { BasePage } from '@zeppos/zml/base-page'
import { httpRequest } from '../shared/http'
import { text, button, fit, setText, setColor } from '../shared/ui'
import { COLORS, SERVER, API_KEY } from '../shared/config'
import { addRecent, getLastPos } from '../shared/dests'
import { distanceM, formatDist } from '../shared/geo'

const store = new LocalStorage()

// Search results for params.q, nearest-first relative to the last GPS fix.
Page(
  BasePage({
    onInit(params) {
      try {
        this.q = JSON.parse(params).q || ''
      } catch (e) {
        this.q = ''
      }
    },

    build() {
      setScrollMode({ mode: SCROLL_MODE_FREE })
      text({ y: px(34), h: px(40), text: fit(this.q, 22), text_size: px(28), color: COLORS.accent })
      this.status = text({ y: px(80), h: px(34), text: 'Searching…', text_size: px(20), color: COLORS.dim })

      const near = getLastPos()
      const qs = `q=${encodeURIComponent(this.q)}` + (near ? `&lat=${near.lat}&lon=${near.lon}` : '')
      httpRequest(this, { method: 'GET', url: `${SERVER}/search?${qs}`, headers: { 'x-api-key': API_KEY }, timeout: 20000 })
        .then((res) => {
          const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
          if (res.status !== 200) throw new Error((body && body.error) || `server ${res.status}`)
          this.show(body.results || [], near)
        })
        .catch((e) => {
          setText(this.status, 'No network or server: ' + String((e && e.message) || e).slice(0, 24))
          setColor(this.status, COLORS.bad)
        })
    },

    show(results, near) {
      if (!results.length) {
        setText(this.status, 'Nothing found')
        return
      }
      setText(this.status, near ? 'Nearest first' : 'Results')
      const list = near ? results.map((r) => ({ ...r, d: distanceM(near, r) })).sort((a, b) => a.d - b.d) : results
      let y = px(120)
      for (const r of list) {
        button({ y, h: px(62), w: px(370), size: px(25), label: fit(r.name, 20), onClick: () => this.go(r) })
        const sub = [r.d !== undefined ? formatDist(r.d) : null, r.detail].filter(Boolean).join(' · ')
        text({ y: y + px(62), h: px(26), text: fit(sub, 34), text_size: px(17), color: COLORS.dim })
        y += px(98)
      }
      text({ y, h: px(90), text: '' })
    },

    go(r) {
      const dest = { name: r.name, lat: r.lat, lon: r.lon }
      addRecent(dest)
      push({ url: 'page/nav', params: JSON.stringify({ mode: store.getItem('mode', 'gps'), dest }) })
    },
  }),
)
