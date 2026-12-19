const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { generateSecret } = require('otplib')
const { envSchema } = require('../src/config/env.schema')
const { readSecrets, saveSecret } = require('../security/setup-mfa.cjs')

// config/mailer reads env when it loads, so each case loads it fresh with its own settings
const loadMailer = (settings) => {
  const stub = (file, exports) => { const id = require.resolve('../src/' + file); require.cache[id] = { id, filename: id, loaded: true, exports } }
  stub('config/env', { env: { MAIL_PORT: 587, MAIL_SECURE: false, MAIL_AUTH: true, MAIL_USER: 'login@example.test', MAIL_PASS: 'x', ...settings } })
  stub('modules/platform/email.queue', { queueEmail: async () => {} })
  stub('utils/alerts', { alertOps: () => {} })
  const id = require.resolve('../src/config/mailer')
  delete require.cache[id]
  return require(id).transporter
}
const senderOf = (transporter) => transporter._defaults.from

test('guests see MAIL_FROM, or the login when it is not set', () => {
  assert.equal(senderOf(loadMailer({ MAIL_HOST: 'smtp.example.test', MAIL_FROM: 'hello@example.test' })), '"Hafletna" <hello@example.test>')
  assert.equal(senderOf(loadMailer({})), '"Hafletna" <login@example.test>')
})

test('a relay with a login must encrypt, a local test inbox need not', () => {
  assert.equal(loadMailer({ MAIL_HOST: 'smtp.example.test' }).options.requireTLS, true)
  assert.equal(loadMailer({ MAIL_HOST: '127.0.0.1', MAIL_AUTH: false }).options.requireTLS, false)
})

test('MAIL_FROM must be an email address, and an empty line counts as not set', () => {
  const { MAIL_FROM } = envSchema.shape
  assert.equal(MAIL_FROM.parse(''), undefined)
  assert.equal(MAIL_FROM.parse('a@example.test'), 'a@example.test')
  assert.equal(MAIL_FROM.safeParse('Hafletna').success, false)
})

test('a login that is not an email needs MAIL_FROM', () => {
  const problems = (change) => {
    const result = envSchema.safeParse({
      DATABASE_URL: 'postgresql://example.test/app', DIRECT_URL: 'postgresql://example.test/app', REDIS_URL: 'redis://example.test',
      JWT_SECRET: 'x'.repeat(32), GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', GOOGLE_CALLBACK_URL: 'http://example.test/callback',
      MAIL_PASS: 'dummy', ...change,
    })
    return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))
  }
  assert.deepEqual(problems({ MAIL_USER: 'login@example.test' }), [])
  assert.deepEqual(problems({ MAIL_USER: 'api-key', MAIL_FROM: 'hello@example.test' }), [])
  assert.deepEqual(problems({ MAIL_USER: 'api-key' }), ['MAIL_FROM'])
})

test('saved authenticator secrets keep other admins and are accepted by the server', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hafletna-mfa-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'mfa.json'), first = randomUUID(), second = randomUUID()
  assert.deepEqual(readSecrets(file), {})
  saveSecret(file, first, generateSecret())
  assert.equal(saveSecret(file, second, generateSecret()), 2)
  const accepted = envSchema.shape.MFA_SECRETS.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(accepted).sort(), [first, second].sort())
  fs.writeFileSync(file, 'SECRET not json')
  assert.throws(() => saveSecret(file, first, generateSecret()), (e) => !e.message.includes('SECRET'))
})
