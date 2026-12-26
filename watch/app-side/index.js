import { BaseSideService } from '@zeppos/zml/base-side'

// Runs inside the Zepp app on the iPhone and relays the watch's web requests
// (see shared/http.js). Replies are always { status, body, via } or { error }.
//
// The Zepp app's fetch() resolved with nothing on the user's iPhone when called
// as fetch({ url, ... }) (zml's relay hit the same thing), so try the
// documented form first, then the standard fetch(url, init) form.
async function readBody(r) {
  if (!r) return null
  if (typeof r.text === 'function') return await r.text() // standard Response
  if (typeof r.body === 'string') return r.body
  return JSON.stringify(r.body === undefined ? null : r.body)
}

async function relay(params, res) {
  const init = { method: params.method || 'GET', headers: params.headers || {} }
  if (params.body !== undefined) init.body = params.body
  const tries = [
    ['obj', () => fetch({ url: params.url, ...init })],
    ['std', () => fetch(params.url, init)],
  ]
  const notes = []
  for (const [via, run] of tries) {
    try {
      const r = await run()
      if (r && r.status !== undefined) {
        return res(null, { status: r.status, body: await readBody(r), via })
      }
      notes.push(`${via}: ${r === undefined ? 'nothing' : typeof r}`)
    } catch (e) {
      notes.push(`${via}: ${String((e && (e.message || e.code)) || e).slice(0, 60)}`)
    }
  }
  res(null, { error: notes.join(' | ') })
}

// The iOS Zepp app runs the phone code from the FIRST install of this appId
// and ignores later updates, so keep this file stable; changing it needs a new
// appId in app.json. This is the code installed with appId 8315224.
const SIDE_VERSION = '0.6.4'

AppSideService(
  BaseSideService({
    onInit() {},
    onRequest(req, res) {
      if (req.method === 'HTTP') return relay(req.params || {}, res)
      if (req.method === 'PING') return res(null, { ok: true, v: SIDE_VERSION, at: Date.now() })
    },
    onRun() {},
    onDestroy() {},
  }),
)
