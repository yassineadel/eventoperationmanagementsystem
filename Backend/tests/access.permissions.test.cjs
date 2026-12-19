// Admin access: super admins from the server settings, console sections for website admins, abilities
// for scanner app admins, and the route guard that maps every /api/admin path to a section.
// No database and no .env: the settings are stubbed.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

function stub(name, exports) {
  const id = require.resolve('../src/' + name)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
stub('config/env', { env: { NODE_ENV: 'test', SUPER_ADMIN_EMAILS: new Set(['owner@example.com', 'partner@example.com']) } })

const access = require('../src/utils/access')
const { requireAbility } = (() => {
  stub('config/db', {})
  stub('utils/revocation', { revoked: async () => false })
  return require('../src/modules/gate/gate.middleware')
})()

const ADMIN = (email, adminPermissions = []) => ({ email, role: 'ADMIN', adminPermissions })

// A tiny Express stand-in: runs a middleware and says whether it let the request through
function runMw(mw, req) {
  let status = 200, body = null, passed = false
  const res = { status(s) { status = s; return this }, json(b) { body = b; return this } }
  mw(req, res, () => { passed = true })
  return { passed, status, body }
}

test('access: super admins come from the settings, whatever is stored, and case does not matter', () => {
  assert.deepEqual(access.adminAccess(ADMIN('Owner@Example.com')), { superAdmin: true, permissions: access.ADMIN_SECTIONS })
  assert.equal(access.adminAccess({ ...ADMIN('owner@example.com'), role: 'USER' }).superAdmin, false, 'a customer account is never a super admin')
})

test('access: other admins get only the sections they were given; new admins get none', () => {
  assert.deepEqual(access.adminAccess(ADMIN('staff@example.com')), { superAdmin: false, permissions: [] })
  assert.deepEqual(access.adminAccess(ADMIN('staff@example.com', ['REFUNDS', 'EVENTS', 'NOT_A_SECTION'])).permissions, ['EVENTS', 'REFUNDS'])
})

test('access: app abilities by role, and full access through a super admin link', () => {
  assert.deepEqual(access.appAccess({ role: 'SCANNER', appPermissions: [] }).permissions, ['SCAN', 'GUEST_LIST'])
  assert.equal(access.appAccess({ role: 'SCANNER', appPermissions: [] }).anyEvent, false)
  assert.deepEqual(access.appAccess({ role: 'APP_ADMIN', appPermissions: [] }).permissions, [], 'app admins start with nothing')
  assert.deepEqual(access.appAccess({ role: 'APP_ADMIN', appPermissions: ['SEND_INVITATIONS'] }).permissions, ['SEND_INVITATIONS'])
  const linked = access.appAccess({ role: 'APP_ADMIN', appPermissions: [], linkedUser: { email: 'partner@example.com', role: 'ADMIN' } })
  assert.deepEqual(linked, { superAdmin: true, permissions: access.APP_ABILITIES, anyEvent: true })
  // Linked to an ordinary admin: no extra powers
  assert.deepEqual(access.appAccess({ role: 'APP_ADMIN', appPermissions: [], linkedUser: { email: 'staff@example.com', role: 'ADMIN' } }).permissions, [])
})

test('access: every /api/admin route belongs to a section, so none is open by accident', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/modules/admin/admin.routes.ts'), 'utf8')
  const paths = [...src.matchAll(/router\.(?:get|post|put|patch|delete)\('([^']+)'/g)].map((m) => m[1])
  assert.ok(paths.length > 40, 'found the admin routes')
  for (const p of paths) {
    const sample = p.replace(/:[A-Za-z]+/g, '00000000-0000-0000-0000-000000000000')
    assert.notEqual(access.adminRuleFor(sample), null, `${p} has no section`)
  }
  // An unknown path is refused
  assert.equal(access.adminRuleFor('/something-new'), null)
})

test('access: the guard maps paths to the right sections', () => {
  const id = '00000000-0000-0000-0000-000000000000'
  assert.deepEqual(access.adminRuleFor(`/events/${id}/invitations`), ['INVITATIONS'])
  assert.deepEqual(access.adminRuleFor(`/events/${id}/invitations/quota`), ['INVITATIONS'])
  assert.deepEqual(access.adminRuleFor(`/events/${id}`), ['EVENTS'])
  assert.deepEqual(access.adminRuleFor('/invitations/events'), ['INVITATIONS'])
  assert.deepEqual(access.adminRuleFor(`/tickets/${id}/resend`), ['ORDERS_TICKETS'])
  assert.equal(access.adminRuleFor(`/users/${id}/role`), 'SUPER')
  assert.deepEqual(access.adminRuleFor(`/users/${id}/block`), ['CUSTOMERS'])
  assert.equal(access.adminRuleFor(`/staff/${id}/abilities`), 'SUPER')
  assert.equal(access.adminRuleFor(`/staff/${id}/link`), 'SUPER')
  assert.deepEqual(access.adminRuleFor(`/staff/${id}/block`), ['GATE_STAFF'])
  assert.deepEqual(access.adminRuleFor('/site-pages'), ['SITE_PAGES'])
  assert.deepEqual(access.adminRuleFor('/site-pages/terms'), ['SITE_PAGES'])
  assert.equal(access.adminRuleFor('/admins'), 'SUPER')
  assert.equal(access.adminRuleFor('/me'), 'ANY')
})

test('access: the guard lets admins into their sections only, and super-only paths to super admins', () => {
  const refundsOnly = { user: { role: 'ADMIN', superAdmin: false, permissions: ['REFUNDS'] } }
  assert.equal(runMw(access.adminRouteGuard, { ...refundsOnly, path: '/refunds' }).passed, true)
  const denied = runMw(access.adminRouteGuard, { ...refundsOnly, path: '/orders' })
  assert.equal(denied.passed, false)
  assert.equal(denied.status, 403)
  assert.equal(runMw(access.adminRouteGuard, { ...refundsOnly, path: '/admins' }).passed, false)
  assert.equal(runMw(access.adminRouteGuard, { ...refundsOnly, path: '/me' }).passed, true)

  const nothing = { user: { role: 'ADMIN', superAdmin: false, permissions: [] } }
  assert.equal(runMw(access.adminRouteGuard, { ...nothing, path: '/dashboard' }).passed, false)

  const superAdmin = { user: { role: 'ADMIN', superAdmin: true, permissions: access.ADMIN_SECTIONS } }
  for (const p of ['/admins', '/dashboard', '/users/x/role', '/staff/x/link']) {
    assert.equal(runMw(access.adminRouteGuard, { ...superAdmin, path: p }).passed, true, p)
  }
})

test('access: app routes need the right ability', () => {
  const mw = requireAbility('SEND_INVITATIONS')
  assert.equal(runMw(mw, { gate: { permissions: ['SEND_INVITATIONS'] } }).passed, true)
  const r = runMw(mw, { gate: { permissions: ['SCAN', 'GUEST_LIST'] } })
  assert.equal(r.passed, false)
  assert.equal(r.status, 403)
  assert.equal(runMw(requireAbility('SCAN', 'GUEST_LIST'), { gate: { permissions: ['GUEST_LIST'] } }).passed, true)
})
