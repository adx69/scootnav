import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLocation, splitShare, allowedUrl, placeFromShare, createDestStore } from '../src/places.js'

test('parses Google, Apple and bare coordinates', () => {
  const g = parseLocation('https://www.google.com/maps/place/SRM+Institute+of+Science+and+Technology/@12.8231,80.0400,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d12.823117!4d80.044421')
  assert.deepEqual(g, { lat: 12.823117, lon: 80.044421, name: 'SRM Institute of Science and Technology' })
  assert.deepEqual(parseLocation('https://maps.apple.com/?ll=12.92,80.11&q=Tambaram'), { lat: 12.92, lon: 80.11, name: 'Tambaram' })
  assert.deepEqual(parseLocation('https://maps.google.com/?q=12.8454,80.0611'), { lat: 12.8454, lon: 80.0611, name: null })
  assert.deepEqual(parseLocation('https://www.google.com/maps/search/12.8454,+80.0611?entry=tts'), { lat: 12.8454, lon: 80.0611, name: null })
  assert.deepEqual(parseLocation(' 25.6029, 85.137 '), { lat: 25.6029, lon: 85.137, name: null })
  assert.deepEqual(parseLocation('Potheri station\n12.8215, 80.0379'), { lat: 12.8215, lon: 80.0379, name: null })
  assert.equal(parseLocation('https://maps.app.goo.gl/abc123'), null)
})

test('splits iOS share text', () => {
  const s = splitShare('Guduvanchery Railway Station\nGST Rd, Guduvanchery, Tamil Nadu 603202\nhttps://maps.app.goo.gl/AbCdEf')
  assert.equal(s.url, 'https://maps.app.goo.gl/AbCdEf')
  assert.equal(s.title, 'Guduvanchery Railway Station')
  assert.equal(s.rest, 'GST Rd, Guduvanchery, Tamil Nadu 603202')
})

test('only follows map hosts', () => {
  assert.ok(allowedUrl('https://maps.app.goo.gl/x'))
  assert.ok(allowedUrl('https://www.google.co.in/maps/place/x'))
  assert.ok(allowedUrl('https://maps.apple.com/?q=x'))
  assert.ok(!allowedUrl('http://maps.app.goo.gl/x'))
  assert.ok(!allowedUrl('https://evil.example/maps.google.com'))
  assert.ok(!allowedUrl('https://169.254.169.254/latest'))
})

// fake fetch: short link -> redirect -> place URL
const fakeFetch = (routes) => async (url) => {
  const r = routes[url]
  if (!r) throw new Error('unexpected fetch ' + url)
  return {
    ok: true,
    headers: { get: (h) => (h === 'location' ? r.location || null : null) },
    text: async () => r.html || '',
    json: async () => r.json,
  }
}

test('resolves a short link through redirects', async () => {
  const f = fakeFetch({
    'https://maps.app.goo.gl/AbCdEf': { location: 'https://www.google.com/maps/place/Guduvanchery/data=!4m2!3m1!1s0x0?entry=s&g_st=ic' },
    'https://www.google.com/maps/place/Guduvanchery/data=!4m2!3m1!1s0x0?entry=s&g_st=ic': { location: '/maps/place/Guduvanchery/@12.84,80.06,15z/data=!3d12.8454!4d80.0611' },
  })
  const p = await placeFromShare('Guduvanchery Railway Station\nhttps://maps.app.goo.gl/AbCdEf', { fetchImpl: f })
  assert.deepEqual(p, { name: 'Guduvanchery Railway Station', lat: 12.8454, lon: 80.0611 })
})

test('falls back to search when the link has no coordinates', async () => {
  const f = async (url) => {
    if (url.startsWith('https://maps.app.goo.gl/')) return { ok: true, headers: { get: () => null }, text: async () => '<html>no coords</html>' }
    assert.ok(url.startsWith('https://photon.komoot.io/api/?'), url)
    assert.ok(url.includes('q=Hotel+Saravana'), url)
    return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: [80.05, 12.83] }, properties: { name: 'Hotel Saravana', city: 'Chennai' } }] }) }
  }
  const p = await placeFromShare('Hotel Saravana\nhttps://maps.app.goo.gl/zzz', { fetchImpl: f })
  assert.deepEqual(p, { name: 'Hotel Saravana', lat: 12.83, lon: 80.05 })
})

test('dest store keeps the latest share and a short history', () => {
  const file = join(tmpdir(), `scootnav-${process.pid}-${Date.now()}.json`)
  const s = createDestStore(file)
  s.share({ name: 'A', lat: 1, lon: 1 })
  s.share({ name: 'B', lat: 2, lon: 2 })
  s.share({ name: 'A again', lat: 1, lon: 1 })
  assert.equal(s.get().pending.name, 'A again')
  assert.deepEqual(s.get().recent.map((r) => r.name), ['A again', 'B'])
  assert.equal(createDestStore(file).get().pending.name, 'A again') // survives restart
})
