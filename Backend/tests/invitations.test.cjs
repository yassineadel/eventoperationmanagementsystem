// Guest invitations: the per-event limit, sending, cancelling and resending. Runs against an in-memory
// stand-in for Prisma and a fake mailer, so it needs no database, sends no email and never loads .env.
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')

function stub(name, exports) {
  const id = require.resolve('../src/' + name)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}

let store
const live = (eventId) => store.invitations.filter((i) => i.eventId === eventId && i.status !== 'CANCELLED')
const db = {
  $executeRaw: async () => 0, // guardTx
  $queryRaw: async (strings, eventId) => {
    // SELECT ... FOR UPDATE on the event row
    const e = store.events.find((x) => x.id === eventId)
    return e ? [{ id: e.id, invitation_quota: e.invitationQuota }] : []
  },
  $transaction: async (fn) => {
    // roll back on error, like the database
    const snapshot = JSON.stringify(store)
    try { return await fn(db) } catch (e) { store = JSON.parse(snapshot, (k, v) => (/At$/.test(k) && v ? new Date(v) : v)); throw e }
  },
  event: {
    findUnique: async ({ where }) => {
      const e = store.events.find((x) => x.id === where.id)
      if (!e) return null
      return { ...e, invitations: store.invitations.filter((i) => i.eventId === e.id).map((i) => ({ ...i, sentBy: { fullName: 'Admin' } })) }
    },
    update: async ({ where, data }) => Object.assign(store.events.find((x) => x.id === where.id), data),
  },
  invitation: {
    count: async ({ where }) => live(where.eventId).length,
    create: async ({ data }) => {
      const row = { id: randomUUID(), status: 'VALID', usedAt: null, cancelledAt: null, emailedAt: null, emailError: null, createdAt: new Date(), ...data }
      store.invitations.push(row)
      return { id: row.id }
    },
    findUnique: async ({ where }) => {
      const i = store.invitations.find((x) => x.id === where.id)
      return i ? { ...i, event: store.events.find((e) => e.id === i.eventId) } : null
    },
    findUniqueOrThrow: async ({ where }) => store.invitations.find((x) => x.id === where.id),
    update: async ({ where, data }) => Object.assign(store.invitations.find((x) => x.id === where.id), data),
    updateMany: async ({ where, data }) => {
      const i = store.invitations.find((x) => x.id === where.id && x.status === where.status)
      if (!i) return { count: 0 }
      Object.assign(i, data)
      return { count: 1 }
    },
  },
  auditLog: { create: async ({ data }) => store.audit.push(data) },
}

let mailFails = new Set()
const mailed = []
stub('config/db', db)
stub('modules/tickets/tickets.service', { newQrToken: () => randomUUID() + randomUUID() })
stub('modules/invitations/invitation-mail', {
  sendInvitationEmail: async (id) => {
    const i = store.invitations.find((x) => x.id === id)
    if (mailFails.has(i.guestEmail)) throw new Error('550 mailbox not found')
    mailed.push(i.guestEmail)
  },
})

// The venue's areas: one kept for invited guests, so the limit is capped at its places
let venueAreas = []
stub('modules/venues/venues.service', {
  getVenueCategories: async () => venueAreas,
  invitationAreaOf: (cats) => {
    const areas = cats.filter((c) => c.invitationOnly)
    return areas.length ? { label: areas.map((c) => c.label).join(' & '), capacity: areas.reduce((n, c) => n + c.capacity, 0) } : null
  },
})

const inv = require('../src/modules/invitations/invitations.service')

const admin = randomUUID()
let event
const guest = (n, group = 'FAMILY') => ({ name: `Guest Number ${n}`, email: `guest${n}@example.com`, group })

beforeEach(() => {
  event = { id: randomUUID(), name: 'Nasser', status: 'PUBLISHED', startAt: new Date(Date.now() + 86_400_000), invitationQuota: 0, venue: { slug: 'al-manara-arena' } }
  store = { events: [event], invitations: [], audit: [] }
  mailFails = new Set()
  mailed.length = 0
  venueAreas = []
})
const ev = () => store.events[0]

test('invitations: nothing can be sent until a limit is set', async () => {
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(1)] }), /Set how many invitations/)
  assert.equal(store.invitations.length, 0)
})

test('invitations: guests are sent up to the limit exactly, never past it', async () => {
  await inv.setQuota(admin, event.id, { quota: 3 })
  const after = await inv.sendInvitations(admin, event.id, { guests: [guest(1), guest(2, 'FRIENDS')] })
  assert.equal(after.sent, 2)
  assert.equal(after.remaining, 1)
  assert.deepEqual(after.byGroup, { FAMILY: 1, FRIENDS: 1 })
  assert.deepEqual(mailed, ['guest1@example.com', 'guest2@example.com'])

  // A batch bigger than what is left is refused whole: no partial sends
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(3), guest(4)] }), /Only 1 of 3/)
  assert.equal(store.invitations.length, 2)

  await inv.sendInvitations(admin, event.id, { guests: [guest(3)] })
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(5)] }), /All 3 invitations have been sent/)
})

test('invitations: cancelling frees a place; the limit cannot drop below what was sent', async () => {
  await inv.setQuota(admin, event.id, { quota: 2 })
  await inv.sendInvitations(admin, event.id, { guests: [guest(1), guest(2)] })
  await assert.rejects(inv.setQuota(admin, event.id, { quota: 1 }), /2 invitations have already been sent/)

  const [first] = store.invitations
  const after = await inv.cancelInvitation(admin, first.id)
  assert.equal(first.status, 'CANCELLED')
  assert.equal(after.remaining, 1)
  await inv.setQuota(admin, event.id, { quota: 1 })
  assert.equal(ev().invitationQuota, 1)
})

test('invitations: a checked-in guest cannot be cancelled, and a cancelled one cannot be resent', async () => {
  await inv.setQuota(admin, event.id, { quota: 2 })
  await inv.sendInvitations(admin, event.id, { guests: [guest(1), guest(2)] })
  const [used, other] = store.invitations
  used.status = 'USED'
  await assert.rejects(inv.cancelInvitation(admin, used.id), /already been checked in/)
  await inv.cancelInvitation(admin, other.id)
  await assert.rejects(inv.resendInvitation(admin, other.id), /was cancelled/)
})

test('invitations: guest details are checked and tidied', async () => {
  await inv.setQuota(admin, event.id, { quota: 5 })
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [] }), /at least one guest/)
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [{ ...guest(1), email: 'nope' }] }), /valid email/)
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [{ ...guest(1), group: 'VIP' }] }), /Family or Friends/)
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(1), { ...guest(2), name: ' ' }] }), /guest 2/)
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: Array.from({ length: inv.MAX_BATCH + 1 }, (_, i) => guest(i)) }), /up to 50/)
  assert.equal(store.invitations.length, 0)

  await inv.sendInvitations(admin, event.id, { guests: [{ name: '  Mona   Adel ', email: ' Mona@Example.COM ', group: 'friends' }] })
  assert.deepEqual([store.invitations[0].guestName, store.invitations[0].guestEmail, store.invitations[0].group], ['Mona Adel', 'mona@example.com', 'FRIENDS'])
})

test('invitations: a failed email is recorded and can be resent', async () => {
  await inv.setQuota(admin, event.id, { quota: 2 })
  mailFails.add('guest1@example.com')
  const after = await inv.sendInvitations(admin, event.id, { guests: [guest(1), guest(2)] })
  const failed = after.invitations.find((i) => i.guestEmail === 'guest1@example.com')
  assert.match(failed.emailError, /550/)
  assert.equal(failed.emailedAt, null)
  // The other guest still got theirs
  assert.deepEqual(mailed, ['guest2@example.com'])

  await assert.rejects(inv.resendInvitation(admin, failed.id), { status: 502 })
  mailFails.clear()
  await inv.resendInvitation(admin, failed.id)
  const fixed = store.invitations.find((i) => i.id === failed.id)
  assert.equal(fixed.emailError, null)
  assert.ok(fixed.emailedAt instanceof Date)
})

test('invitations: none for a cancelled or finished event; limits are whole numbers', async () => {
  await assert.rejects(inv.setQuota(admin, event.id, { quota: -1 }), /whole number/)
  await assert.rejects(inv.setQuota(admin, event.id, { quota: 2.5 }), /whole number/)
  await assert.rejects(inv.setQuota(admin, event.id, { quota: 'lots' }), /whole number/)
  await inv.setQuota(admin, event.id, { quota: 5 })

  ev().startAt = new Date(Date.now() - 13 * 3_600_000)
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(1)] }), /already taken place/)
  ev().startAt = new Date(Date.now() + 3_600_000)
  ev().status = 'CANCELLED'
  await assert.rejects(inv.sendInvitations(admin, event.id, { guests: [guest(1)] }), /cancelled/)
  assert.equal(store.invitations.length, 0)
  assert.ok(store.audit.some((a) => a.action === 'INVITATION_QUOTA_SET'))
})

test('invitations: the app and the website share one limit; the app sender is recorded', async () => {
  await inv.setQuota(admin, event.id, { quota: 2 })
  const staffId = randomUUID()
  await inv.sendInvitations({ staffId }, event.id, { guests: [guest(1)] })
  await inv.sendInvitations(admin, event.id, { guests: [guest(2)] })
  // The limit is used up by the two together
  await assert.rejects(inv.sendInvitations({ staffId }, event.id, { guests: [guest(3)] }), /All 2 invitations have been sent/)
  const [fromApp, fromWeb] = store.invitations
  assert.equal(fromApp.sentByStaffId, staffId)
  assert.equal(fromApp.sentById, undefined)
  assert.equal(fromWeb.sentById, admin)
  const appAudit = store.audit.find((a) => a.action === 'INVITATIONS_SENT' && a.actorStaffId === staffId)
  assert.equal(appAudit.details.from, 'app')
  assert.equal(appAudit.actorUserId, undefined)
  await inv.resendInvitation({ staffId }, fromWeb.id)
  assert.ok(store.audit.some((a) => a.action === 'INVITATION_RESENT' && a.actorStaffId === staffId))
})

test('invitations: the limit is capped by the venue\'s invitations area', async () => {
  venueAreas = [{ key: 'GENERAL', label: 'General Admission', capacity: 950, invitationOnly: false }, { key: 'FAMILY_FRIENDS', label: 'Family & Friends', capacity: 150, invitationOnly: true }]
  await assert.rejects(inv.setQuota(admin, event.id, { quota: 151 }), /Family & Friends area holds 150 people/)
  const list = await inv.setQuota(admin, event.id, { quota: 150 })
  assert.equal(list.quota, 150)
  assert.deepEqual(list.area, { label: 'Family & Friends', capacity: 150 })
})
