const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync, readdirSync } = require('node:fs')
const path = require('node:path')
const { randomBytes, randomUUID } = require('node:crypto')
const jwt = require('jsonwebtoken')
const ts = require('typescript')
const { Prisma } = require('@prisma/client')
const { signWebsiteSession, signGateSession, verifySession, sessionToken } = require('../src/utils/sessions')
const { resetPasswordSchema } = require('../src/modules/auth/auth.schemas')
const { StripeProvider } = require('../src/modules/payments/stripe.provider')
const Stripe = require('stripe')
const root = path.resolve(__dirname, '../..')

test('account, reservation and checkout data must follow the declared field types', () => {
  const { updateProfileSchema } = require('../src/modules/auth/auth.schemas')
  const { holdSchema, checkoutSchema } = require('../src/modules/orders/booking.schemas')
  const name = { fullName: "ليلى O'Brien" }
  assert.ok(updateProfileSchema.safeParse(name).success)
  assert.ok(!updateProfileSchema.safeParse({ ...name, role: 'ADMIN' }).success)
  assert.ok(!updateProfileSchema.safeParse({ fullName: '<Guest>' }).success)
  const hold = { eventId: randomUUID(), ticketCategoryId: randomUUID(), quantity: 1 }
  assert.ok(holdSchema.safeParse(hold).success)
  assert.ok(holdSchema.safeParse({ eventId: hold.eventId, seatIds: [randomUUID()] }).success)
  assert.ok(!holdSchema.safeParse({ ...hold, quantity: [1] }).success)
  const order = { eventId: hold.eventId, policyAccepted: true, idempotencyKey: randomUUID(),
    attendees: [{ holdId: randomUUID(), names: [name.fullName] }] }
  assert.ok(checkoutSchema.safeParse(order).success)
  assert.ok(!checkoutSchema.safeParse({ ...order, eventId: {} }).success)
  assert.ok(!checkoutSchema.safeParse({ ...order, amount: 1 }).success)
})

test('Google sign-in requires matching browser state and clears it on success', () => {
  const { googleState } = require('../src/modules/auth/google-state')
  const flow = googleState(true)
  const cookies = {}
  const res = {
    cookie(name, value, options) {
      assert.ok(options.secure && options.httpOnly && options.sameSite === 'lax')
      cookies[name] = value
    },
    clearCookie(name) { delete cookies[name] },
    status(code) { assert.equal(code, 403); return this },
    json() {},
  }
  const state = flow.issue(res)
  let called = 0
  const next = () => { called++ }
  flow.verify({ cookies, query: {} }, res, next)
  flow.verify({ cookies: {}, query: { state } }, res, next)
  assert.equal(called, 0)
  flow.verify({ cookies, query: { state } }, res, next)
  assert.equal(called, 1)
  assert.deepEqual(cookies, {})
})

test('website and scanner sessions have distinct types, unique IDs and fixed verification rules', () => {
  const key = randomBytes(32).toString('hex')
  const user = { id: randomUUID(), role: 'USER' }
  const web = signWebsiteSession(user, key)
  const staff = signGateSession(user.id, key)
  assert.notEqual(web, signWebsiteSession(user, key))
  assert.equal(verifySession(web, key, 'web'), user.id)
  assert.equal(verifySession(staff, key, 'gate'), user.id)
  assert.throws(() => verifySession(web, key, 'gate'))
  assert.throws(() => verifySession(staff, key, 'web'))
  assert.equal(sessionToken(undefined, 'Bearer ' + web), web)
  assert.equal(sessionToken(undefined, 'Basic example'), undefined)
  assert.equal(verifySession(jwt.sign(user, key, { expiresIn: 60 }), key, 'web'), user.id)
  for (const options of [{}, { expiresIn: -1 }, { algorithm: 'HS512', expiresIn: 60 }]) {
    assert.throws(() => verifySession(jwt.sign(user, key, options), key, 'web'))
  }
})

test('new passwords are bounded by UTF-8 bytes and reset codes are numeric', () => {
  const input = { email: 'test@example.org', code: '123456', newPassword: 'Aa12' + 'ب'.repeat(34) }
  assert.ok(resetPasswordSchema.safeParse(input).success)
  assert.ok(!resetPasswordSchema.safeParse({ ...input, newPassword: input.newPassword + 'b' }).success)
  assert.ok(!resetPasswordSchema.safeParse({ ...input, code: 'abcdef' }).success)
})

test('Prisma binds data separately from SQL text', () => {
  const name = "O'Brien"
  const query = Prisma.sql`SELECT ${name} AS display_name`
  assert.equal(query.text, 'SELECT $1 AS display_name')
  assert.deepEqual(query.values, [name])
})

test('backend raw Prisma queries follow the tagged template convention', () => {
  const src = path.join(root, 'Backend/src')
  for (const name of readdirSync(src, { recursive: true }).filter(file => file.endsWith('.ts'))) {
    const file = ts.createSourceFile(name, readFileSync(path.join(src, name), 'utf8'), ts.ScriptTarget.Latest, true)
    function visit(node) {
      if (ts.isPropertyAccessExpression(node)) {
        const prop = node.name.text
        const location = name + ':' + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1)
        assert.ok(!['$queryRawUnsafe', '$executeRawUnsafe'].includes(prop), location)
        assert.ok(!(prop === 'raw' && node.expression.getText() === 'Prisma'), location)
        if (['$queryRaw', '$executeRaw'].includes(prop)) {
          assert.ok(ts.isTaggedTemplateExpression(node.parent) && node.parent.tag === node, location)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
})

test('Stripe adapter verifies the signed event bytes offline', () => {
  const key = 'sk_test_local'
  const secret = randomBytes(32).toString('hex')
  const payload = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_test' } } })
  const header = new Stripe(key).webhooks.generateTestHeaderString({ payload, secret })
  const provider = new StripeProvider(key, secret)
  assert.deepEqual(provider.parseWebhook(Buffer.from(payload), header), { providerTxId: 'pi_test', outcome: 'SUCCEEDED' })
  assert.throws(() => provider.parseWebhook(Buffer.from(payload + ' '), header))
})

for (const project of ['Backend', 'Frontend', 'Scanner']) {
  test(project + ' lockfile pins npm registry tarballs with SHA-512 integrity metadata', () => {
    const lock = require(path.join(root, project, 'package-lock.json'))
    for (const [name, pkg] of Object.entries(lock.packages)) {
      if (!name) continue
      assert.equal(new URL(pkg.resolved).origin, 'https://registry.npmjs.org', name)
      assert.match(pkg.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, name)
    }
  })
}

test('production requires matching Stripe keys, encrypted connections and distinct MFA secrets', () => {
  const { envSchema } = require('../src/config/env.schema')
  const database = 'postgresql://example.test/app?sslmode=require&sslaccept=strict'
  const valid = {
    NODE_ENV: 'production', DATABASE_URL: database, DIRECT_URL: database, REDIS_URL: 'rediss://example.test',
    FRONTEND_URL: 'https://example.test', GOOGLE_CALLBACK_URL: 'https://example.test/callback',
    GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', JWT_SECRET: randomBytes(32).toString('hex'),
    MAIL_USER: 'test@example.org', MAIL_PASS: 'dummy', PAYMENT_PROVIDER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_dummy', STRIPE_PUBLISHABLE_KEY: 'pk_test_dummy', STRIPE_WEBHOOK_SECRET: 'whsec_dummy',
  }
  assert.equal(envSchema.safeParse(valid).success, true)
  for (const change of [
    { PAYMENT_PROVIDER: 'simulator' }, { STRIPE_SECRET_KEY: 'sk_live_dummy' }, { STRIPE_WEBHOOK_SECRET: undefined },
    { DATABASE_URL: 'postgresql://example.test/app' }, { REDIS_URL: 'redis://example.test' },
    { FRONTEND_URL: 'http://example.test' }, { MFA_SECRETS: JSON.stringify({ [randomUUID()]: 'A'.repeat(32), [randomUUID()]: 'A'.repeat(32) }) },
  ]) assert.equal(envSchema.safeParse({ ...valid, ...change }).success, false)
})
