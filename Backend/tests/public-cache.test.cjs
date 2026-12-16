const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { gunzipSync } = require('node:zlib')
const { sendCachedJson, clearPublicCache } = require('../src/utils/publicCache')

// Just enough of Express's req/res for the cache to send a response
const fakeReq = (headers = {}) => ({ headers })
const fakeRes = () => {
  const res = { statusCode: 0, headers: {}, body: null }
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v }
  res.vary = field => { res.headers.vary = [res.headers.vary, field].filter(Boolean).join(', ') }
  res.status = (code) => { res.statusCode = code; return res }
  res.end = (body) => { res.body = body ?? null; return res }
  return res
}
const json = (res) => JSON.parse((res.headers['content-encoding'] === 'gzip' ? gunzipSync(res.body) : res.body).toString())
const tick = () => new Promise((r) => setImmediate(r))

beforeEach(() => clearPublicCache())

test('cached JSON keeps escaping and existing Vary fields', async () => {
  const res = fakeRes()
  res.vary('Origin')
  const event = { name: 'Music <Hall> & Friends' }
  await sendCachedJson(fakeReq(), res, 'event', 1000, async () => event)
  assert.doesNotMatch(res.body.toString(), /[<>&]/)
  assert.deepEqual(json(res), event)
  assert.equal(res.headers.vary, 'Origin, Accept-Encoding')
})

test('visitors arriving together share one load (single flight)', async () => {
  let loads = 0
  const load = async () => { loads++; await tick(); return { n: loads } }
  const responses = Array.from({ length: 50 }, fakeRes)
  await Promise.all(responses.map((res) => sendCachedJson(fakeReq(), res, 'k', 1000, load)))
  assert.equal(loads, 1)
  for (const res of responses) assert.deepEqual(json(res), { n: 1 })
})

test('a fresh page is served from memory, an old one is served stale while it refreshes', async () => {
  let version = 1
  const load = async () => ({ version })
  await sendCachedJson(fakeReq(), fakeRes(), 'k', 20, load)
  version = 2
  const fresh = fakeRes()
  await sendCachedJson(fakeReq(), fresh, 'k', 20, load)
  assert.deepEqual(json(fresh), { version: 1 })

  await new Promise((r) => setTimeout(r, 30))
  const stale = fakeRes()
  await sendCachedJson(fakeReq(), stale, 'k', 20, load)
  assert.deepEqual(json(stale), { version: 1 }, 'served instantly from the old copy')
  await tick()
  const refreshed = fakeRes()
  await sendCachedJson(fakeReq(), refreshed, 'k', 20, load)
  assert.deepEqual(json(refreshed), { version: 2 }, 'background refresh landed')
})

test('clearing drops every page, so admin edits show at once', async () => {
  let version = 1
  const load = async () => ({ version })
  await sendCachedJson(fakeReq(), fakeRes(), 'k', 60_000, load)
  version = 2
  clearPublicCache()
  const res = fakeRes()
  await sendCachedJson(fakeReq(), res, 'k', 60_000, load)
  assert.deepEqual(json(res), { version: 2 })
})

test('errors reach the caller and are never cached', async () => {
  let fail = true
  const load = async () => { if (fail) throw new Error('Event not found'); return { ok: true } }
  await assert.rejects(sendCachedJson(fakeReq(), fakeRes(), 'k', 60_000, load), /Event not found/)
  fail = false
  const res = fakeRes()
  await sendCachedJson(fakeReq(), res, 'k', 60_000, load)
  assert.deepEqual(json(res), { ok: true })
})

test('sends gzip when accepted, 304 when the browser already has it, and CDN headers', async () => {
  const big = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `Event ${i}` })) }
  const first = fakeRes()
  await sendCachedJson(fakeReq({ 'accept-encoding': 'gzip, br' }), first, 'k', 15_000, async () => big)
  assert.equal(first.statusCode, 200)
  assert.equal(first.headers['content-encoding'], 'gzip')
  assert.deepEqual(json(first), big)
  assert.match(first.headers['cache-control'], /public, max-age=0, s-maxage=15, stale-while-revalidate=30/)

  const plain = fakeRes()
  await sendCachedJson(fakeReq(), plain, 'k', 15_000, async () => big)
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.deepEqual(json(plain), big)

  const again = fakeRes()
  await sendCachedJson(fakeReq({ 'if-none-match': first.headers.etag }), again, 'k', 15_000, async () => big)
  assert.equal(again.statusCode, 304)
  assert.equal(again.body, null)
})
