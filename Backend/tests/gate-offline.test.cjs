// Gate app offline features: the new-events cutoff, the guest-list download, offline scan sync and
// manual admission. Runs in its own process against an in-memory stand-in for Prisma, so it needs no
// database and never loads .env.
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { Prisma } = require('@prisma/client')

function stub(name, exports) {
  const id = require.resolve('../src/' + name)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}

const CUTOFF = new Date('2026-12-17T00:00:00+02:00')
const env = { NODE_ENV: 'test', JWT_SECRET: randomBytes(32).toString('hex'), GATE_EVENTS_FROM: CUTOFF }

// ─── In-memory Prisma ──────────────────────────────────────────────────────
let store
const db = {
  $executeRaw: async () => 0, // guardTx
  $transaction: async (fn) => fn(db),
  event: {
    findFirst: async ({ where, select }) => {
      const e = store.events.find((x) => x.id === where.id && (!where.createdAt || x.createdAt >= where.createdAt.gte))
      if (!e) return null
      const staffId = select.staffAssignments.where.staffId
      return {
        id: e.id,
        status: e.status,
        staffAssignments: store.assignments.filter((a) => a.eventId === e.id && a.staffId === staffId && !a.revokedAt),
      }
    },
    findMany: async (args) => {
      store.lastEventQuery = args.where
      return []
    },
  },
  ticket: {
    findMany: async ({ where }) =>
      store.tickets
        .filter((t) => t.eventId === where.eventId && (!where.updatedAt || t.updatedAt > where.updatedAt.gt))
        .map(view),
    findUnique: async ({ where }) => {
      const t = store.tickets.find((x) => (where.id ? x.id === where.id : x.qrToken === where.qrToken))
      return t ? view(t) : null
    },
    updateMany: async ({ where, data }) => {
      const t = store.tickets.find((x) => x.id === where.id && x.status === where.status)
      if (!t) return { count: 0 }
      Object.assign(t, data, { updatedAt: new Date() })
      return { count: 1 }
    },
  },
  invitation: {
    findMany: async ({ where }) =>
      store.invitations
        .filter((i) => i.eventId === where.eventId && (!where.updatedAt || i.updatedAt > where.updatedAt.gt))
        .map(invView),
    findUnique: async ({ where }) => {
      const i = store.invitations.find((x) => (where.id ? x.id === where.id : x.qrToken === where.qrToken))
      return i ? invView(i) : null
    },
    updateMany: async ({ where, data }) => {
      const i = store.invitations.find((x) => x.id === where.id && x.status === where.status)
      if (!i) return { count: 0 }
      Object.assign(i, data, { updatedAt: new Date() })
      return { count: 1 }
    },
  },
  scanRecord: {
    findUnique: async ({ where }) => store.scans.find((s) => s.clientScanId === where.clientScanId) ?? null,
    findUniqueOrThrow: async ({ where }) => {
      const s = store.scans.find((x) => x.clientScanId === where.clientScanId)
      const t = store.tickets.find((x) => x.id === s.ticketId)
      const i = store.invitations.find((x) => x.id === s.invitationId)
      return { ...s, ticket: t ? view(t) : null, invitation: i ? invView(i) : null }
    },
    findMany: async ({ where }) => store.scans.filter((s) => where.clientScanId.in.includes(s.clientScanId)),
    create: async ({ data }) => {
      if (store.scans.some((s) => s.clientScanId === data.clientScanId)) {
        throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '5' })
      }
      store.scans.push({ isConflict: false, rejectReason: null, ...data })
    },
  },
  device: { upsert: async () => ({ id: 'device-1', isActive: true, activatedAt: new Date() }) },
}

// The fields the service selects for a ticket: it reads the event status and category through relations
function view(t) {
  const event = store.events.find((e) => e.id === t.eventId)
  return {
    ...t,
    event: { status: event.status },
    ticketCategory: { name: t.category },
    seat: t.seat ?? null,
  }
}

function invView(i) {
  const event = store.events.find((e) => e.id === i.eventId)
  return { ...i, event: { status: event.status } }
}

stub('config/env', { env })
stub('config/db', db)

const gate = require('../src/modules/gate/gate.service')
const { offlineSyncSchema, manualAdmitSchema, MAX_SYNC_BATCH } = require('../src/modules/gate/gate.schemas')

// ─── Fixtures ──────────────────────────────────────────────────────────────
const scanner = randomUUID()
const admin = randomUUID()
let newEvent, oldEvent

function ticket(eventId, extra = {}) {
  const t = {
    id: randomUUID(),
    eventId,
    qrToken: randomBytes(32).toString('base64url'),
    status: 'VALID',
    usedAt: null,
    attendeeName: 'Guest ' + store.tickets.length,
    category: 'Floor',
    updatedAt: new Date(Date.now() - 60_000),
    ...extra,
  }
  store.tickets.push(t)
  return t
}

beforeEach(() => {
  newEvent = { id: randomUUID(), status: 'PUBLISHED', createdAt: new Date(CUTOFF.getTime() + 86_400_000) }
  oldEvent = { id: randomUUID(), status: 'PUBLISHED', createdAt: new Date(CUTOFF.getTime() - 86_400_000) }
  store = {
    events: [newEvent, oldEvent],
    assignments: [
      { eventId: newEvent.id, staffId: scanner, revokedAt: null },
      { eventId: oldEvent.id, staffId: scanner, revokedAt: null },
    ],
    tickets: [],
    invitations: [],
    scans: [],
  }
})

function invitation(eventId, extra = {}) {
  const i = {
    id: randomUUID(),
    eventId,
    qrToken: randomBytes(32).toString('base64url'),
    status: 'VALID',
    usedAt: null,
    guestName: 'Invited ' + store.invitations.length,
    group: 'FAMILY',
    updatedAt: new Date(Date.now() - 60_000),
    ...extra,
  }
  store.invitations.push(i)
  return i
}

const base = { staffId: scanner, role: 'SCANNER', deviceIdentifier: 'phone-a' }
const offlineQr = (t, minutesAgo, localResult = 'ACCEPTED', extra = {}) => ({
  clientScanId: randomUUID(),
  eventId: t.eventId,
  method: 'QR',
  code: t.qrToken,
  scannedAt: new Date(Date.now() - minutesAgo * 60_000),
  localResult,
  ...extra,
})

// ─── New-events cutoff ─────────────────────────────────────────────────────
test('gate: only events created after the cutoff reach the app', async () => {
  await gate.getAssignedEvents(scanner, { role: 'SCANNER', superAdmin: false, permissions: ['SCAN', 'GUEST_LIST'] })
  assert.deepEqual(store.lastEventQuery.createdAt, { gte: CUTOFF })

  const old = ticket(oldEvent.id)
  // Even an assigned scanner and an app admin can't download or scan an event from before the cutoff
  await assert.rejects(gate.getEventManifest(scanner, 'SCANNER', oldEvent.id), { status: 404 })
  await assert.rejects(gate.getEventManifest(admin, 'APP_ADMIN', oldEvent.id), { status: 404 })
  await assert.rejects(
    gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: oldEvent.id, code: old.qrToken }),
    { status: 404 },
  )
  assert.equal(old.status, 'VALID')
})

test('gate: a scanner without an assignment is refused; an app admin is not', async () => {
  store.assignments = []
  await assert.rejects(gate.getEventManifest(scanner, 'SCANNER', newEvent.id), { status: 403 })
  const manifest = await gate.getEventManifest(admin, 'APP_ADMIN', newEvent.id)
  assert.equal(manifest.eventId, newEvent.id)
})

// ─── Guest-list download ───────────────────────────────────────────────────
test('gate: the guest list carries QR hashes, never the codes, and no prices', async () => {
  const seated = ticket(newEvent.id, { seat: { section: 'ORC', row: 'A', number: 5 } })
  ticket(newEvent.id)
  ticket(oldEvent.id)

  const manifest = await gate.getEventManifest(scanner, 'SCANNER', newEvent.id)
  assert.equal(manifest.full, true)
  assert.equal(manifest.eventStatus, 'PUBLISHED')
  assert.equal(manifest.tickets.length, 2)

  const row = manifest.tickets.find((t) => t.id === seated.id)
  assert.equal(row.qrHash, createHash('sha256').update(seated.qrToken).digest('hex'))
  assert.equal(row.seat, 'ORC-A-5')
  const text = JSON.stringify(manifest)
  for (const t of store.tickets) assert.ok(!text.includes(t.qrToken), 'a raw QR code was sent to the phone')
  assert.ok(!/price|amount|revenue/i.test(text))
})

test('gate: a refresh returns only tickets changed since the last download', async () => {
  ticket(newEvent.id, { updatedAt: new Date(Date.now() - 3_600_000) })
  const first = await gate.getEventManifest(scanner, 'SCANNER', newEvent.id)

  const usedElsewhere = store.tickets[0]
  Object.assign(usedElsewhere, { status: 'USED', usedAt: new Date(), updatedAt: new Date(Date.now() + 1000) })
  const sold = ticket(newEvent.id, { updatedAt: new Date(Date.now() + 1000) })

  const changes = await gate.getEventManifest(scanner, 'SCANNER', newEvent.id, first.generatedAt)
  assert.equal(changes.full, false)
  assert.deepEqual(changes.tickets.map((t) => t.id).sort(), [usedElsewhere.id, sold.id].sort())
  assert.equal(changes.tickets.find((t) => t.id === usedElsewhere.id).status, 'USED')
})

// ─── Offline sync ──────────────────────────────────────────────────────────
test('gate: an offline admission marks the ticket used at the time of the scan', async () => {
  const t = ticket(newEvent.id)
  const scan = offlineQr(t, 10)
  const [outcome] = await gate.syncOfflineScans({ ...base, scans: [scan] })

  assert.deepEqual(outcome, { clientScanId: scan.clientScanId, status: 'SAVED', result: 'ACCEPTED', conflict: false })
  assert.equal(t.status, 'USED')
  assert.equal(t.usedAt.getTime(), scan.scannedAt.getTime())
  const record = store.scans[0]
  assert.equal(record.recordedOffline, true)
  assert.equal(record.isConflict, false)
  assert.equal(record.scannedAt.getTime(), scan.scannedAt.getTime())

  // Once synced, the QR code is disabled online too
  const online = await gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, code: t.qrToken })
  assert.equal(online.result, 'REJECTED')
  assert.equal(online.reason, 'ALREADY_USED')
})

test('gate: uploading the same batch again changes nothing', async () => {
  const t = ticket(newEvent.id)
  const scans = [offlineQr(t, 5)]
  await gate.syncOfflineScans({ ...base, scans })
  const [again] = await gate.syncOfflineScans({ ...base, scans })
  assert.equal(again.status, 'DUPLICATE')
  assert.equal(again.result, 'ACCEPTED')
  assert.equal(store.scans.length, 1)
})

test('gate: two phones admitting one ticket offline flags the later scan as a conflict', async () => {
  const t = ticket(newEvent.id)
  const phoneA = offlineQr(t, 20)
  const phoneB = offlineQr(t, 15)

  // Phone B reconnects first, but phone A scanned earlier
  const [b] = await gate.syncOfflineScans({ ...base, deviceIdentifier: 'phone-b', scans: [phoneB] })
  assert.equal(b.conflict, false)
  const [a] = await gate.syncOfflineScans({ ...base, scans: [phoneA] })
  assert.equal(a.result, 'ACCEPTED')
  assert.equal(a.conflict, true)
  assert.equal(store.scans[1].rejectReason, 'ALREADY_USED')
  assert.equal(store.scans[1].isConflict, true)

  // Within one batch the oldest scan is handled first
  const u = ticket(newEvent.id)
  const late = offlineQr(u, 1)
  const early = offlineQr(u, 30)
  const outcomes = await gate.syncOfflineScans({ ...base, scans: [late, early] })
  assert.deepEqual(outcomes.map((o) => o.clientScanId), [late.clientScanId, early.clientScanId])
  assert.equal(outcomes[1].conflict, false)
  assert.equal(outcomes[0].conflict, true)
  assert.equal(u.usedAt.getTime(), early.scannedAt.getTime())
})

test('gate: an offline admission of a refunded ticket is saved and flagged', async () => {
  const t = ticket(newEvent.id, { status: 'REFUNDED' })
  const [outcome] = await gate.syncOfflineScans({ ...base, scans: [offlineQr(t, 3)] })
  assert.equal(outcome.conflict, true)
  assert.equal(store.scans[0].result, 'ACCEPTED')
  assert.equal(store.scans[0].rejectReason, 'REFUNDED')
  assert.equal(store.scans[0].isConflict, true)
  assert.equal(t.status, 'REFUNDED')
})

test('gate: a guest turned away offline does not use up their ticket', async () => {
  // Bought after the phone's last download, so it was "not on the offline list"
  const t = ticket(newEvent.id)
  const [outcome] = await gate.syncOfflineScans({
    ...base,
    scans: [offlineQr(t, 2, 'REJECTED', { localReason: 'INVALID' })],
  })
  assert.equal(outcome.result, 'REJECTED')
  assert.equal(store.scans[0].rejectReason, 'INVALID')
  assert.equal(t.status, 'VALID')
})

test('gate: scans for an event the staff member may not work are refused, not saved', async () => {
  store.assignments = []
  const t = ticket(newEvent.id)
  const [outcome] = await gate.syncOfflineScans({ ...base, scans: [offlineQr(t, 2)] })
  assert.equal(outcome.status, 'REFUSED')
  assert.equal(store.scans.length, 0)
  assert.equal(t.status, 'VALID')
})

test('gate: a scan time ahead of the server clock is recorded as the upload time', async () => {
  const t = ticket(newEvent.id)
  const before = Date.now()
  await gate.syncOfflineScans({ ...base, scans: [offlineQr(t, -60)] })
  assert.ok(store.scans[0].scannedAt.getTime() <= Date.now())
  assert.ok(store.scans[0].scannedAt.getTime() >= before)
})

// ─── Manual admission ──────────────────────────────────────────────────────
test('gate: admitting from the guest list is recorded as MANUAL and works once', async () => {
  const t = ticket(newEvent.id)
  const first = await gate.checkIn({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, method: 'MANUAL', ticketId: t.id })
  assert.equal(first.result, 'ACCEPTED')
  assert.equal(store.scans[0].method, 'MANUAL')
  assert.equal(store.scans[0].scannedCode, null)

  const second = await gate.checkIn({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, method: 'MANUAL', ticketId: t.id })
  assert.equal(second.result, 'REJECTED')
  assert.equal(second.reason, 'ALREADY_USED')
})

// ─── Request validation ────────────────────────────────────────────────────
test('gate: sync batches are checked before they reach the service', () => {
  const t = { eventId: randomUUID(), qrToken: 'code' }
  const wire = (s) => ({ ...s, scannedAt: s.scannedAt.toISOString() })
  const one = wire(offlineQr(t, 1))

  assert.equal(offlineSyncSchema.safeParse({ scans: [one] }).success, true)
  assert.equal(offlineSyncSchema.safeParse({ scans: [] }).success, false)
  assert.equal(offlineSyncSchema.safeParse({ scans: [one, one] }).success, false, 'repeated clientScanId')
  assert.equal(offlineSyncSchema.safeParse({ scans: [{ ...one, price: 1 }] }).success, false, 'unknown field')
  assert.equal(offlineSyncSchema.safeParse({ scans: [{ ...one, scannedAt: 'yesterday' }] }).success, false)
  assert.equal(offlineSyncSchema.safeParse({ scans: [{ ...one, method: 'MANUAL' }] }).success, false, 'manual needs ticketId')

  const many = Array.from({ length: MAX_SYNC_BATCH + 1 }, () => ({ ...one, clientScanId: randomUUID() }))
  assert.equal(offlineSyncSchema.safeParse({ scans: many }).success, false)
  // A full batch stays well under the sync route's 128 KiB body limit
  assert.ok(JSON.stringify({ scans: many.slice(0, MAX_SYNC_BATCH).map((s) => ({ ...s, code: 'x'.repeat(200) })) }).length < 128 * 1024)

  assert.equal(manualAdmitSchema.safeParse({ clientScanId: 'a', eventId: randomUUID(), ticketId: 'nope' }).success, false)
})

test('gate sessions require the approved phone, current activation and unblocked staff', async () => {
  stub('config/redis', { get: async () => null })
  const { protectGate } = require('../src/modules/gate/gate.middleware')
  const { signGateSession } = require('../src/utils/sessions')
  const staff = { id: randomUUID(), role: 'SCANNER', isBlocked: false }
  const device = { id: randomUUID(), isActive: true, activatedAt: new Date(1000) }
  db.staffAccount = { findUnique: async () => staff }
  db.device.findUnique = async ({ where }) => where.deviceIdentifier === 'phone' ? device : null
  const token = signGateSession(staff.id, env.JWT_SECRET, device.id + ':1000')
  async function status(phone) {
    const req = { headers: { authorization: 'Bearer ' + token }, get: () => phone }
    const res = { status(code) { this.code = code; return this }, json() {} }
    await protectGate(req, res, () => res.status(200))
    return res.code
  }
  assert.equal(await status('phone'), 200)
  assert.equal(await status('other'), 403)
  staff.isBlocked = true
  assert.equal(await status('phone'), 403)
  staff.isBlocked = false
  device.isActive = false
  assert.equal(await status('phone'), 403)
  device.isActive = true
  device.activatedAt = new Date(2000)
  assert.equal(await status('phone'), 403)
})

// ─── Guest invitations ─────────────────────────────────────────────────────
test('gate: invitations are on the guest list as hashes, labelled Family or Friends', async () => {
  ticket(newEvent.id)
  const fam = invitation(newEvent.id)
  const fri = invitation(newEvent.id, { group: 'FRIENDS', status: 'CANCELLED' })
  invitation(oldEvent.id)

  const manifest = await gate.getEventManifest(scanner, 'SCANNER', newEvent.id)
  assert.equal(manifest.tickets.length, 3)
  const row = manifest.tickets.find((t) => t.id === fam.id)
  assert.equal(row.qrHash, createHash('sha256').update(fam.qrToken).digest('hex'))
  assert.equal(row.attendeeName, fam.guestName)
  assert.equal(row.category, 'Family invitation')
  assert.equal(manifest.tickets.find((t) => t.id === fri.id).status, 'CANCELLED')
  assert.ok(!JSON.stringify(manifest).includes(fam.qrToken), 'a raw invitation code was sent to the phone')
})

test('gate: an invitation admits its guest once, online', async () => {
  const inv = invitation(newEvent.id, { group: 'FRIENDS' })
  const first = await gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, code: inv.qrToken })
  assert.deepEqual(first, { result: 'ACCEPTED', attendeeName: inv.guestName, category: 'Friends invitation' })
  assert.equal(inv.status, 'USED')
  assert.equal(store.scans[0].invitationId, inv.id)
  assert.equal(store.scans[0].ticketId, null)

  const again = await gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, code: inv.qrToken })
  assert.equal(again.result, 'REJECTED')
  assert.equal(again.reason, 'ALREADY_USED')
})

test('gate: a cancelled invitation, or one for another event, is turned away', async () => {
  const cancelled = invitation(newEvent.id, { status: 'CANCELLED' })
  const other = invitation(oldEvent.id)
  const r1 = await gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, code: cancelled.qrToken })
  assert.equal(r1.reason, 'INVITATION_CANCELLED')
  const r2 = await gate.scanTicket({ ...base, clientScanId: randomUUID(), eventId: newEvent.id, code: other.qrToken })
  assert.equal(r2.reason, 'WRONG_EVENT')
  assert.equal(other.status, 'VALID')
})

test('gate: a repeated invitation scan gets the same answer', async () => {
  const inv = invitation(newEvent.id)
  const clientScanId = randomUUID()
  await gate.scanTicket({ ...base, clientScanId, eventId: newEvent.id, code: inv.qrToken })
  const replay = await gate.scanTicket({ ...base, clientScanId, eventId: newEvent.id, code: inv.qrToken })
  assert.equal(replay.result, 'ACCEPTED')
  assert.equal(replay.attendeeName, inv.guestName)
  assert.equal(store.scans.length, 1)
})

test('gate: offline invitation admissions sync, and a cancelled one is flagged for review', async () => {
  const ok = invitation(newEvent.id)
  const late = invitation(newEvent.id, { status: 'CANCELLED' })
  const manual = invitation(newEvent.id)
  const scans = [
    offlineQr({ eventId: newEvent.id, qrToken: ok.qrToken }, 10),
    offlineQr({ eventId: newEvent.id, qrToken: late.qrToken }, 8),
    { clientScanId: randomUUID(), eventId: newEvent.id, method: 'MANUAL', ticketId: manual.id, scannedAt: new Date(Date.now() - 5 * 60_000), localResult: 'ACCEPTED' },
  ]
  const outcomes = await gate.syncOfflineScans({ ...base, scans })
  assert.deepEqual(outcomes.map((o) => [o.status, o.result, o.conflict]), [['SAVED', 'ACCEPTED', false], ['SAVED', 'ACCEPTED', true], ['SAVED', 'ACCEPTED', false]])
  assert.equal(ok.status, 'USED')
  assert.equal(ok.usedAt.getTime(), scans[0].scannedAt.getTime())
  assert.equal(manual.status, 'USED')
  const flagged = store.scans.find((r) => r.invitationId === late.id)
  assert.equal(flagged.isConflict, true)
  assert.equal(flagged.rejectReason, 'INVITATION_CANCELLED')
})

// ─── Invitations from the app ──────────────────────────────────────────────
const appAdmin = (extra = {}) => ({ staffId: scanner, role: 'APP_ADMIN', superAdmin: false, permissions: ['SEND_INVITATIONS'], ...extra })

test('gate: app invitations only for events the admin is assigned to; super admins any event', async () => {
  await gate.assertInvitationEvent(appAdmin(), newEvent.id)
  store.assignments = []
  await assert.rejects(gate.assertInvitationEvent(appAdmin(), newEvent.id), { status: 403 })
  await gate.assertInvitationEvent(appAdmin({ superAdmin: true }), newEvent.id)
  // Events from before the app's cutoff never reach it, also for super admins
  await assert.rejects(gate.assertInvitationEvent(appAdmin({ superAdmin: true }), oldEvent.id), { status: 404 })
})

test('gate: an app admin who only handles invitations sees just their assigned events', async () => {
  await gate.getAssignedEvents(scanner, { role: 'APP_ADMIN', superAdmin: false, permissions: ['SEND_INVITATIONS'] })
  assert.ok(store.lastEventQuery.staffAssignments, 'limited to assigned events')
  await gate.getAssignedEvents(scanner, { role: 'APP_ADMIN', superAdmin: false, permissions: ['SCAN'] })
  assert.equal(store.lastEventQuery.staffAssignments, undefined, 'scanning app admins see every event, as before')
  await gate.getAssignedEvents(scanner, { role: 'APP_ADMIN', superAdmin: true, permissions: [] })
  assert.equal(store.lastEventQuery.staffAssignments, undefined)
})
