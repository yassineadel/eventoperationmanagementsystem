// This test file runs in its own process. Replace external services before
// importing application modules so the suite never loads .env or contacts a host.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const express = require('express')
const sharp = require('sharp')
const { signWebsiteSession } = require('../src/utils/sessions')

function stub(name, exports) {
  const id = require.resolve('../src/' + name)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
const env = {
  NODE_ENV: 'test', AI_PRIVATE_RECORDS: 'true', FRONTEND_URL: 'http://localhost:5173',
  JWT_SECRET: randomBytes(32).toString('hex'),
  CLOUDINARY_API_SECRET: randomBytes(32).toString('hex'),
  CLOUDINARY_API_KEY: 'example', CLOUDINARY_CLOUD_NAME: 'example',
  SUPER_ADMIN_EMAILS: new Set(),
}
const db = { user: {}, order: {}, ticket: {} }
const redis = { get: async () => null, set: async () => {} }
const mail = { sendPasswordResetEmail: async () => {} }
stub('config/env', { env })
stub('config/db', db)
stub('config/redis', redis)
stub('config/mailer', mail)
stub('config/google', {})
stub('modules/tickets/ticket-mail', {})
stub('modules/inventory/inventory.service', {})
stub('modules/payments/payments.service', {})
stub('modules/admin/admin.service', { EVENT_CATEGORIES: [] })
stub('modules/intelligence/knowledge/search', {})

const { protect, restrictTo } = require('../src/middleware/auth.middleware')
const { forgotPasswordHandler, login } = require('../src/modules/auth/auth.controller')
const { getMyTicket } = require('../src/modules/tickets/tickets.service')
const { getMyOrder } = require('../src/modules/orders/orders.service')
const { signEventPosterUpload, signParams } = require('../src/modules/uploads/uploads.service')
const { chatToolsFor, runChatTool, newToolContext } = require('../src/modules/intelligence/chat/tools')

function response() {
  return { status(code) { this.code = code; return this }, json(data) { this.data = data } }
}

test('current role, account blocks and logout govern protected requests', async () => {
  const id = randomUUID()
  const token = signWebsiteSession({ id, role: 'ADMIN' }, env.JWT_SECRET)
  const account = { email: 'test@example.org', role: 'USER', isBlocked: false }
  db.user.findUnique = async () => account
  async function authorize() {
    const req = { cookies: { token }, headers: {} }
    const res = response()
    await protect(req, res, () => restrictTo('ADMIN')(req, res, () => res.status(200)))
    return res.code
  }
  assert.equal(await authorize(), 403)
  account.role = 'ADMIN'
  assert.equal(await authorize(), 200)
  account.isBlocked = true
  assert.equal(await authorize(), 403)
  account.isBlocked = false
  redis.get = async key => key.startsWith('revoked:web:') ? String(Math.floor(Date.now() / 1000)) : null
  assert.equal(await authorize(), 401)
  redis.get = async () => 'blacklisted'
  assert.equal(await authorize(), 401)
  redis.get = async () => null
})

test('password recovery uses one public response and sends only to registered accounts', async () => {
  const req = { body: { email: 'sample@example.org' } }
  const sent = []
  mail.sendPasswordResetEmail = async email => sent.push(email)
  const missing = response(), found = response()
  db.user.findUnique = async () => null
  await forgotPasswordHandler(req, missing)
  assert.equal(sent.length, 0)
  db.user.findUnique = async () => ({ id: randomUUID() })
  await forgotPasswordHandler(req, found)
  assert.deepEqual(sent, [req.body.email])
  assert.equal(found.code, 200)
  assert.equal(missing.code, found.code)
  assert.deepEqual(missing.data, found.data)
})

test('account controllers keep unexpected errors for the safe Express handler', async () => {
  const req = { body: { email: 'sample@example.org' } }
  const res = response()
  db.user.findUnique = async () => { throw new Error('private detail') }
  await assert.rejects(login(req, res), /private detail/)
  assert.equal(res.data, undefined)
  db.user.findUnique = async () => null
  await login(req, res)
  assert.equal(res.code, 401)
  assert.deepEqual(res.data, { message: 'Invalid credentials' })
})

test('order and ticket detail lookups include the account scope', async () => {
  const userId = randomUUID(), id = randomUUID()
  db.order.findFirst = async ({ where }) => {
    assert.deepEqual(where, { id, userId })
    return null
  }
  db.ticket.findFirst = async ({ where }) => {
    assert.deepEqual(where, { id, OR: [{ holderId: userId }, { transfers: { some: { fromUserId: userId } } }] })
    return null
  }
  await assert.rejects(getMyOrder(userId, id), { status: 404 })
  await assert.rejects(getMyTicket(userId, id), { status: 404 })
})

test('refund eligibility uses the same transaction as the ticket lock', async () => {
  const { requestRefund } = require('../src/modules/tickets/refunds.service')
  const ticketId = randomUUID()
  const steps = []
  const tx = {
    $executeRaw: async () => steps.push('sql'),
    ticket: { findUnique: async ({ where }) => {
      assert.equal(where.id, ticketId)
      steps.push('read')
      return null
    } },
  }
  db.$transaction = async run => run(tx)
  try {
    await assert.rejects(requestRefund(randomUUID(), ticketId), { status: 404 })
    assert.deepEqual(steps, ['sql', 'sql', 'read'])
  } finally {
    delete db.$transaction
  }
})

test('poster signature binds image formats and folder without returning the secret', () => {
  const upload = signEventPosterUpload()
  const { allowed_formats, folder, timestamp, signature } = upload.fields
  assert.equal(allowed_formats, 'jpg,jpeg,png,webp')
  assert.equal(folder, 'hafletna/events')
  assert.equal(signature, signParams({ allowed_formats, folder, timestamp }, env.CLOUDINARY_API_SECRET))
  assert.ok(!JSON.stringify(upload).includes(env.CLOUDINARY_API_SECRET))
})

test('poster API verifies the actor and image before sending fresh WebP bytes to storage', async t => {
  const { safeError } = require('../src/middleware/httpSecurity')
  const app = express()
  app.use('/api/uploads', require('../src/modules/uploads/uploads.routes').default)
  app.use(safeError)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const request = globalThis.fetch
  const storage = []
  const url = 'https://res.cloudinary.com/example/image/upload/v1/poster.webp'
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    storage.push({ target, file: init.body.get('file') })
    return Response.json({ secure_url: url })
  })
  const id = randomUUID()
  const account = { email: 'admin@example.org', isBlocked: false, role: 'USER' }
  db.user.findUnique = async () => account
  const token = signWebsiteSession({ id, role: 'USER' }, env.JWT_SECRET)
  const send = (type, body, auth = true, path = 'event-poster') =>
    request('http://127.0.0.1:' + server.address().port + '/api/uploads/' + path, {
      method: 'POST', body, headers: { 'Content-Type': type, ...(auth ? { authorization: 'Bearer ' + token } : {}) },
    })
  const image = () => sharp({ create: { width: 12, height: 9, channels: 3, background: 'blue' } })
  const png = await image().png().toBuffer()
  assert.equal((await send('image/png', png, false)).status, 401)
  assert.equal((await send('image/png', png)).status, 403)
  // An admin needs the Events (or Venues) section to upload posters
  account.role = 'ADMIN'
  account.adminPermissions = []
  assert.equal((await send('image/png', png)).status, 403)
  account.adminPermissions = ['EVENTS']
  assert.equal((await send('image/png', png, true, 'event-poster-signature')).status, 404)
  for (const [type, data, status] of [
    ['application/pdf', 'example', 415], ['image/png', 'not a photo', 415],
    ['image/jpeg', png, 415], ['image/png', png.subarray(0, 12), 422],
    ['image/png', Buffer.alloc(10 * 1024 * 1024 + 1), 413],
  ]) assert.equal((await send(type, data)).status, status)
  assert.equal(storage.length, 0)
  for (const format of ['png', 'jpeg', 'webp']) {
    const original = await image().withMetadata().toFormat(format).toBuffer()
    const result = await send('image/' + format, original)
    assert.equal(result.status, 201)
    assert.deepEqual(await result.json(), { url })
    const { target, file } = storage.at(-1)
    assert.equal(target, 'https://api.cloudinary.com/v1_1/example/image/upload')
    assert.equal(file.type, 'image/webp')
    const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    assert.equal(meta.format, 'webp')
    assert.equal(meta.exif, undefined)
    assert.equal(meta.width, 12)
  }
  assert.equal(storage.length, 3)
  const secret = env.CLOUDINARY_API_SECRET
  try {
    delete env.CLOUDINARY_API_SECRET
    assert.equal((await send('image/png', png)).status, 503)
    assert.equal(storage.length, 3)
  } finally {
    env.CLOUDINARY_API_SECRET = secret
  }
  // The first nine admin attempts counted, including rejected images.
  for (let n = 0; n < 3; n++) assert.equal((await send('text/plain', 'example')).status, 415)
  assert.equal((await send('image/png', png)).status, 429)
  assert.equal(storage.length, 3)
})

test('chat tool lists and authorization distinguish guest, customer and administrator', async () => {
  const names = role => new Set(chatToolsFor(role).map(tool => tool.name))
  const guest = names('visitor'), customer = names('customer'), admin = names('admin')
  assert.ok(customer.has('get_my_orders') && !guest.has('get_my_orders'))
  const adminOnly = [...admin].filter(name => !guest.has(name))
  assert.ok(adminOnly.length > 0)
  for (const name of adminOnly) {
    assert.ok(!customer.has(name))
    const result = await runChatTool(newToolContext(), randomUUID())({ name, args: {} })
    assert.match(result.error, /administrators/)
  }
  const result = await runChatTool(newToolContext())({ name: 'get_my_orders', args: {} })
  assert.match(result.error, /not signed in/)
})

test('assembled Express app applies origin, body, account and upload policies in order', async t => {
  const app = require('../src/app').default
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const records = []
  t.mock.method(console, 'warn', record => records.push(JSON.parse(record)))
  const actor = { id: randomUUID(), email: 'user@example.org', role: 'USER', isBlocked: false }
  db.user.findUnique = async () => actor
  const cookie = 'token=' + signWebsiteSession(actor, env.JWT_SECRET)
  const send = (path, type, body, origin = env.FRONTEND_URL) =>
    fetch(base + '/api/' + path, { method: 'POST', headers: { 'Content-Type': type, cookie, origin }, body })

  const health = await fetch(base + '/health')
  assert.deepEqual(await health.json(), { status: 'ok' })
  const denied = await send('orders/checkout', 'application/json', '{}', 'https://other.example.org')
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('cache-control'), 'no-store')
  assert.equal((await send('orders/checkout', 'application/json', '{}')).status, 400)
  assert.equal((await send('inventory/holds', 'text/plain', 'hello')).status, 415)
  assert.equal((await send('uploads/event-poster', 'image/jpeg', 'example')).status, 403)
  actor.role = 'ADMIN'
  actor.adminPermissions = ['VENUES']
  assert.equal((await send('uploads/event-poster', 'image/jpeg', 'example')).status, 415)
  assert.deepEqual(records.map(record => record.reason), ['origin', 'field_validation', 'content_type', undefined, 'invalid_image'])
  assert.ok(!JSON.stringify(records).includes(cookie))
})

test('admin MFA gates access, rejects replay, requires recent verification and expires after a password change', async t => {
  const { generateSecret, generate } = require('otplib')
  const { verifyFactor } = require('../src/middleware/auth.middleware')
  const user = { id: randomUUID(), role: 'ADMIN', email: 'admin@example.org', passwordHash: 'before' }
  const secret = generateSecret()
  const token = signWebsiteSession(user, env.JWT_SECRET)
  const req = { cookies: { token }, headers: {}, method: 'GET', body: { code: await generate({ secret }) } }
  const cache = new Map()
  env.MFA_SECRETS = { [user.id]: secret }
  t.after(() => { delete env.MFA_SECRETS })
  db.user.findUnique = async () => user
  t.mock.method(redis, 'get', async k => cache.get(k))
  t.mock.method(redis, 'set', async (k, v, _, ttl, nx) => {
    if (nx && cache.has(k)) return null
    cache.set(k, v)
    return 'OK'
  })
  async function status() {
    const res = response()
    await protect(req, res, () => res.status(200))
    return res.code
  }
  assert.equal(await status(), 403)
  await verifyFactor(req, response())
  assert.equal(await status(), 200)
  const replay = response()
  await verifyFactor(req, replay)
  assert.equal(replay.code, 403)
  for (const key of cache.keys()) if (key.startsWith('mfa:')) cache.set(key, String(Date.now() - 301000))
  assert.equal(await status(), 200)
  req.method = 'PATCH'
  assert.equal(await status(), 403)
  user.passwordHash = 'after'
  assert.equal(await status(), 401)
})

test('public AI mode excludes private tools and refuses direct account and admin calls', async () => {
  const { chatRole } = require('../src/modules/intelligence/chat/privacy')
  const adminTool = chatToolsFor('admin').find(t => t.name.startsWith('admin_')).name
  assert.equal(chatRole({ role: 'unknown' }), 'visitor')
  env.AI_PRIVATE_RECORDS = 'false'
  try {
    for (const role of ['USER', 'ADMIN']) assert.equal(chatRole({ role }), 'visitor')
    for (const role of ['admin', 'customer']) assert.deepEqual(chatToolsFor(role), chatToolsFor('visitor'))
    for (const name of [adminTool, 'get_my_orders']) {
      const result = await runChatTool(newToolContext(), randomUUID(), true)({ name, args: {} })
      assert.match(result.error, /disabled/)
    }
  } finally { env.AI_PRIVATE_RECORDS = 'true' }
})

test('mood storage is opt-in and omits message bodies', async () => {
  const { recordMood } = require('../src/modules/intelligence/chat/mood')
  const rows = []
  db.chatMood = { create: async ({ data }) => rows.push(data) }
  const input = { asker: 'visitor', mood: 'calm', arabic: false, topic: 'events', text: 'private text' }
  try {
    recordMood(input)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(rows.length, 0)
    env.AI_MOOD_ANALYTICS = 'true'
    recordMood(input)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(rows, [{ mood: 'CALM', asker: 'VISITOR', language: 'en', topic: 'events', eventId: null }])
  } finally {
    delete env.AI_MOOD_ANALYTICS
    delete db.chatMood
  }
})
