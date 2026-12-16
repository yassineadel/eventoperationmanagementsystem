const { test } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const { once } = require('node:events')
const cookieParser = require('cookie-parser')
const { apiInput, apiPrivacy, browserWrites, safeError, securityEvents } = require('../src/middleware/httpSecurity')

test('API input rejects unexpected file bodies and malformed objects, preserving text and raw webhooks', async t => {
  const app = express()
  app.post('/signed', express.raw({ type: 'application/json' }), apiInput, (req, res) => res.send(req.body))
  app.use(express.json(), apiInput, safeError)
  app.post('/json', (req, res) => res.json(req.body))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const send = (body, type = 'application/json', path = '/json') =>
    fetch('http://127.0.0.1:' + server.address().port + path, { method: 'POST', body, headers: { 'Content-Type': type } })
  assert.equal((await send('file', 'multipart/form-data')).status, 415)
  assert.equal((await send('[]')).status, 400)
  assert.equal((await send(JSON.stringify({ field: { constructor: 'unused' } }))).status, 400)
  const text = { name: "O'Brien", city: 'القاهرة' }
  assert.deepEqual(await (await send(JSON.stringify(text))).json(), text)
  const raw = '{ "event": "example" }'
  assert.equal(await (await send(raw, 'application/json', '/signed')).text(), raw)
})

test('browser write policy, native clients and privacy of audit records', async t => {
  const app = express()
  const origin = 'https://ui.example.org'
  const logs = []
  t.mock.method(console, 'warn', record => logs.push(JSON.parse(record)))
  app.use(cookieParser(), securityEvents, browserWrites(origin))
  app.all('/example', (_req, res) => res.sendStatus(204))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const cookie = 'token=private-value'
  for (const [method, headers, status] of [
    ['GET', { cookie }, 204], ['POST', { cookie, origin }, 204],
    ['PATCH', { cookie, origin: 'https://other.example.org' }, 403],
    ['DELETE', { cookie }, 403], ['POST', { origin: 'null' }, 403],
    ['POST', { 'Sec-Fetch-Site': 'cross-site' }, 403],
    ['POST', { authorization: 'Bearer native' }, 204], ['POST', {}, 204],
  ]) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/example?q=private-value', { method, headers })
    assert.equal(res.status, status)
    if (status === 403) assert.equal(logs.at(-1).requestId, res.headers.get('x-request-id'))
  }
  assert.equal(logs.length, 4)
  assert.ok(logs.every(entry => entry.reason === 'origin'))
  assert.ok(!JSON.stringify(logs).includes('private-value'))
})

test('API response policies without external services', async t => {
  const app = express()
  app.use('/api', apiPrivacy, express.json({ limit: 32 }))
  app.post('/api/example', (_req, res) => res.json({ ok: true }))
  app.get('/api/error', () => { throw new Error('private detail') })
  app.use(safeError)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  for (const [body, status, expected] of [
    ['{}', 200, { ok: true }],
    ['{"private":', 400, { message: 'Invalid request' }],
    [JSON.stringify('x'.repeat(40)), 413, { message: 'Request too large' }],
    [null, 500, { message: 'Internal server error' }],
  ]) {
    await t.test(String(status), async () => {
      const res = await fetch(base + (body ? '/api/example' : '/api/error'),
        body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body } : {})
      assert.equal(res.status, status)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.deepEqual(await res.json(), expected)
    })
  }
})
