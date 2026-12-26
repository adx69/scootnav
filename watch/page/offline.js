import { px } from '@zos/utils'
import { setScrollMode, SCROLL_MODE_FREE } from '@zos/page'
import { setPageBrightTime, resetPageBrightTime } from '@zos/display'
import { BasePage } from '@zeppos/zml/base-page'
import { httpRequest } from '../shared/http'
import { text, button, setText, setColor } from '../shared/ui'
import { COLORS, SERVER, API_KEY } from '../shared/config'
import { REGIONS } from '../shared/regions'
import { getIndex, setRegion, saveTile, deleteRegion } from '../shared/tiles'

const BATCH_BYTES = 24000
const BATCH_MAX = 40

// Download road tiles for an area so the map keeps working with no network.
Page(
  BasePage({
    build() {
      setScrollMode({ mode: SCROLL_MODE_FREE })
      text({ y: px(36), h: px(40), text: 'Offline maps', text_size: px(32), color: COLORS.accent })
      text({ y: px(78), h: px(48), text: 'Download while you have network.\nTap an area to download or update.', text_size: px(17), color: COLORS.dim })

      this.ui = {}
      REGIONS.forEach((r, n) => {
        const y = px(140 + n * 150)
        button({ y, h: px(64), w: px(340), label: r.name, onClick: () => this.download(r) })
        const status = text({ y: y + px(66), h: px(28), text: this.statusOf(r), text_size: px(18), color: COLORS.dim })
        button({ y: y + px(96), h: px(40), w: px(160), label: 'Delete', onClick: () => this.remove(r) })
        this.ui[r.id] = { status }
      })
      text({ y: px(140 + REGIONS.length * 150 + 10), h: px(80), text: '' })
    },

    statusOf(r) {
      const e = getIndex()[r.id]
      if (!e) return 'Not downloaded'
      const d = new Date(e.at)
      return `${e.tiles.length} tiles · ${kb(e.bytes)} · ${d.getDate()}/${d.getMonth() + 1}`
    },

    say(r, msg, color = COLORS.dim) {
      setText(this.ui[r.id].status, msg)
      setColor(this.ui[r.id].status, color)
    },

    async get(path) {
      let last
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await httpRequest(this, { method: 'GET', url: SERVER + path, headers: { 'x-api-key': API_KEY }, timeout: 45000 })
          const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
          if (res.status !== 200) throw new Error((body && body.error) || `server ${res.status}`)
          return body
        } catch (e) {
          last = e
        }
      }
      throw last
    },

    async download(r) {
      if (this.busy) return
      this.busy = true
      setPageBrightTime({ brightTime: 10 * 60 * 1000 })
      this.say(r, 'Asking server…')
      try {
        const pack = await this.get(`/pack?region=${r.id}`)
        const batches = []
        let batch = []
        let size = 0
        for (const t of pack.tiles) {
          if (batch.length && (size + t[2] > BATCH_BYTES || batch.length >= BATCH_MAX)) {
            batches.push(batch)
            batch = []
            size = 0
          }
          batch.push(t)
          size += t[2]
        }
        if (batch.length) batches.push(batch)

        let done = 0
        let bytes = 0
        for (const b of batches) {
          const res = await this.get('/tiles?k=' + b.map((t) => `${t[0]}_${t[1]}`).join(','))
          for (const t of res.tiles) saveTile(t)
          done += b.length
          for (const t of b) bytes += t[2]
          this.say(r, `${done}/${pack.tiles.length} tiles · ${kb(bytes)}`, COLORS.text)
        }
        setRegion(r.id, { tiles: pack.tiles.map((t) => [t[0], t[1]]), bytes, at: Date.now() })
        this.say(r, this.statusOf(r), COLORS.ok)
      } catch (e) {
        const m = e && e.message ? e.message : String(e)
        this.say(r, 'Failed: ' + m.slice(0, 30), COLORS.bad)
      } finally {
        this.busy = false
        resetPageBrightTime()
      }
    },

    remove(r) {
      if (this.busy) return
      if (!getIndex()[r.id]) return this.say(r, 'Nothing to delete')
      deleteRegion(r.id)
      this.say(r, 'Deleted')
    },
  }),
)

function kb(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`
}
