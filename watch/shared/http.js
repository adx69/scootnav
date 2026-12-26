// Web requests from the watch, relayed by ScootNav's phone side (app-side/index.js)
// inside the Zepp app. We don't use zml's page.httpRequest(): on the Active 2
// (zml 0.0.43) its reply arrives empty ("cannot read property 'status' of
// undefined"), so we talk to the phone connection directly.
// opts: { method, url, headers, body, timeout } → { status, body }
export function httpRequest(page, opts) {
  const timeout = opts.timeout || 20000
  const params = { ...opts, timeout }
  if (params.body && typeof params.body !== 'string') params.body = JSON.stringify(params.body)
  // Errors are tagged with where they happened: "link:" = Bluetooth/zml
  // messaging, "phone:" = the relay's fetch on the iPhone.
  const msg = (e) => String((e && (e.message || e.reason || e.code)) || e)
  return page.messaging
    .request({ method: 'HTTP', params }, { timeout: timeout + 5000 })
    .catch((e) => {
      const err = new Error('link: ' + msg(e))
      err.stack = (e && e.stack) || ''
      throw err
    })
    .then((res) => {
      if (!res) throw new Error('link: empty reply')
      if (res.error) throw new Error('phone: ' + res.error)
    let body = res.body
    if (typeof body === 'string' && body.length && (body[0] === '{' || body[0] === '[')) {
      try {
        body = JSON.parse(body)
      } catch (e) {}
    }
    return { status: res.status, body, via: res.via }
  })
}
