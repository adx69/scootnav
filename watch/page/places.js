import * as hmUI from '@zos/ui'
import { push } from '@zos/router'
import { px } from '@zos/utils'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { LocalStorage } from '@zos/storage'
import { BasePage } from '@zeppos/zml/base-page'
import { httpRequest } from '../shared/http'
import { W, text, button, fit } from '../shared/ui'
import { COLORS, SERVER, API_KEY } from '../shared/config'
import { PLACES } from '../shared/places'
import { addRecent, getRecent, getSharedCache, setSharedCache, ago } from '../shared/dests'

const store = new LocalStorage()
const ROW = px(70)
const ITEM_H = px(62)
const ITEM_W = px(360)
const SHARED_MAX_AGE = 3 * 24 * 3600 * 1000 // shares older than 3 days drop off

const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4

// Pick a destination: search, places shared from the phone, recent, saved.
// "Mode" switches between real GPS and a simulated ride.
Page(
  BasePage({
    build() {
      setScrollMode({ mode: SCROLL_MODE_FREE })
      this.mode = store.getItem('mode', 'gps')
      this.shared = getSharedCache()
      this.widgets = []
      this.render()
      this.refreshShared()
    },

    add(w) {
      this.widgets.push(w)
      return w
    },

    label(y, str) {
      this.add(text({ y, h: px(30), text: str, text_size: px(19), color: COLORS.dim }))
      return y + px(32)
    },

    item(y, dest, color) {
      this.add(button({ y, h: ITEM_H, w: ITEM_W, size: px(26), color, label: fit(dest.name, 20), onClick: () => this.go(dest) }))
      return y + ROW
    },

    render() {
      for (const w of this.widgets) hmUI.deleteWidget(w)
      this.widgets = []
      let y = px(34)
      this.add(text({ y, h: px(40), text: 'Go to', text_size: px(32), color: COLORS.accent }))
      y += px(46)
      this.modeBtn = this.add(button({ y, h: px(52), w: px(260), size: px(24), label: this.modeLabel(), onClick: () => this.toggleMode() }))
      y += px(62)
      this.add(button({ y, h: ITEM_H, w: ITEM_W, size: px(28), color: 0x0b5cad, label: 'Search…', onClick: () => this.openKeyboard() }))
      y += ROW + px(6)

      const fresh = (this.shared.recent || []).filter((r) => r.at && Date.now() - r.at < SHARED_MAX_AGE).slice(0, 3)
      const shown = []
      if (fresh.length) {
        y = this.label(y, `From phone · ${ago(fresh[0].at)}`)
        for (const d of fresh) {
          y = this.item(y, d, 0x14532d)
          shown.push(d)
        }
      }
      const recent = getRecent().filter((r) => !shown.some((s) => same(s, r))).slice(0, 4)
      if (recent.length) {
        y = this.label(y, 'Recent')
        for (const d of recent) {
          y = this.item(y, d)
          shown.push(d)
        }
      }
      y = this.label(y, 'Saved')
      for (const d of PLACES) y = this.item(y, d)
      // bottom padding so the last button can scroll above the round edge
      this.add(text({ y, h: px(90), text: '' }))
    },

    // places shared from the iPhone Shortcut (kept for offline use)
    refreshShared() {
      httpRequest(this, { method: 'GET', url: SERVER + '/dest', headers: { 'x-api-key': API_KEY }, timeout: 15000 })
        .then((res) => {
          const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
          if (res.status !== 200 || !body) return
          const before = JSON.stringify(this.shared)
          setSharedCache(body)
          this.shared = getSharedCache()
          if (JSON.stringify(this.shared) !== before) this.render()
        })
        .catch(() => {})
    },

    openKeyboard() {
      hmUI.createKeyboard({
        inputType: hmUI.inputType.CHAR,
        text: '',
        onComplete: (_, result) => {
          hmUI.deleteKeyboard()
          const q = ((result && result.data) || '').trim()
          if (q) push({ url: 'page/results', params: JSON.stringify({ q }) })
        },
        onCancel: () => hmUI.deleteKeyboard(),
      })
    },

    go(dest) {
      addRecent(dest)
      push({ url: 'page/nav', params: JSON.stringify({ mode: this.mode, dest: { name: dest.name, lat: dest.lat, lon: dest.lon } }) })
    },

    modeLabel() {
      return this.mode === 'gps' ? 'Mode: GPS' : 'Mode: Simulate'
    },

    toggleMode() {
      this.mode = this.mode === 'gps' ? 'sim' : 'gps'
      store.setItem('mode', this.mode)
      this.modeBtn.setProperty(hmUI.prop.TEXT, this.modeLabel())
    },
  }),
)
