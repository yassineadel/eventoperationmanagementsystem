import { demoStaff } from './demo'
import bcrypt from 'bcrypt'
import { createHash } from 'node:crypto'
import { signGateSession } from '../../utils/sessions'
import { Prisma } from '@prisma/client'
import prisma from '../../config/db'
import { env } from '../../config/env'
import { guardTx } from '../../utils/guardTx'
import { appAccess } from '../../utils/access'
import type { AppPermission, InvitationGroup, InvitationStatus, ScanMethod, ScanRejectReason, ScanResult, StaffRole, TicketStatus } from '@prisma/client'

// An error that carries the HTTP status to send back (401, 403…)
export class GateError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export const login = async (username: string, password: string, deviceIdentifier?: string) => {
  // 1. Find the staff member
  const staff = await prisma.staffAccount.findUnique({
    where: { username },
    include: { linkedUser: { select: { email: true, role: true, isBlocked: true } } },
  })

  // 2. Check the password against the stored hash.
  //    Same message for "no such user" and "wrong password", so an attacker
  //    can't find out which usernames exist.
  if (!staff || !(await bcrypt.compare(password, staff.passwordHash))) {
    throw new GateError('Wrong username or password', 401)
  }

  // 3. Blocked staff can't log in (FR-APP-07)
  if (staff.isBlocked || (env.NODE_ENV === 'production' && demoStaff.has(staff.username.toLowerCase()))) {
    throw new GateError('This staff account is blocked', 403)
  }

  // 4. Make the token. typ: 'gate' marks it as a staff token, not a website-user token.
  if (!deviceIdentifier || !/^[a-f0-9-]{36}$/i.test(deviceIdentifier)) throw new GateError('Update Scanner and sign in again.')
  const device = await touchDevice(deviceIdentifier, new Date())
  const token = signGateSession(staff.id, env.JWT_SECRET, device.id + ':' + device.activatedAt?.getTime())

  // 5. Send back the token and some basic info. Never send the password hash.
  return {
    token,
    staff: staffView(staff),
  }
}

// What the app shows and allows for this account: its abilities decide which screens appear
// (the server checks them again on every request).
const staffView = (staff: {
  id: string; fullName: string; role: StaffRole; appPermissions: AppPermission[]
  linkedUser: { email: string; role: string; isBlocked: boolean } | null
}) => {
  const linkedUser = staff.linkedUser && !staff.linkedUser.isBlocked ? staff.linkedUser : null
  const access = appAccess({ ...staff, linkedUser })
  return { id: staff.id, fullName: staff.fullName, role: staff.role, superAdmin: access.superAdmin, permissions: access.permissions }
}

/** Who is calling, as protectGate put it on the request */
export type GateCaller = { staffId: string; role: StaffRole; superAdmin: boolean; permissions: AppPermission[] }

// Scanning and the guest list work at every event for app admins (as before abilities existed) and
// super admins; scanners, and app admins who only handle invitations, see their assigned events.
const seesAllEvents = (who: Omit<GateCaller, 'staffId'>) =>
  who.superAdmin || (who.role === 'APP_ADMIN' && who.permissions.some((p) => p === 'SCAN' || p === 'GUEST_LIST'))

/**
 * The staff member's details, for GET /api/gate/me
 */
export const getStaff = async (staffId: string) => {
  const staff = await prisma.staffAccount.findUnique({
    where: { id: staffId },
    select: {
      id: true, fullName: true, username: true, role: true, appPermissions: true,
      linkedUser: { select: { email: true, role: true, isBlocked: true } },
    },
  })
  if (!staff) throw new GateError('Staff account not found', 404)
  return { ...staffView(staff), username: staff.username }
}

/**
 * An assignment is active when it is not revoked and "now" is inside its validFrom/validUntil window
 * (an empty side of the window means no limit). Used by the events list and by scanning, so both follow one rule.
 */
const activeAssignment = (staffId: string, now: Date): Prisma.StaffEventAssignmentWhereInput => ({
  staffId,
  revokedAt: null,
  AND: [
    { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
    { OR: [{ validUntil: null }, { validUntil: { gte: now } }] },
  ],
})

/**
 * Only events created on or after GATE_EVENTS_FROM reach the gate app. Events that were already on the
 * website before the app shipped never appear in it, so nothing about them is sent to the phones.
 * Applied to every gate read and write: events list, guest-list download, scans, sync and manual admission.
 */
const gateEvents = (): Prisma.EventWhereInput =>
  env.GATE_EVENTS_FROM ? { createdAt: { gte: env.GATE_EVENTS_FROM } } : {}

/**
 * The events this staff member can scan: assigned ones for scanners, all for app admins.
 * Only events that haven't ended yet. No prices (FR-APP-08).
 */
export const getAssignedEvents = async (staffId: string, who: Omit<GateCaller, 'staffId'>) => {
  const now = new Date()
  // An event that started up to a day ago may still be running; the exact end is checked below
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)

  const events = await prisma.event.findMany({
    where: {
      ...gateEvents(),
      status: 'PUBLISHED',
      startAt: { gte: oneDayAgo },
      // See seesAllEvents; otherwise only events with an active assignment
      ...(seesAllEvents(who) ? {} : { staffAssignments: { some: activeAssignment(staffId, now) } }),
    },
    select: {
      id: true, name: true, startAt: true, durationMinutes: true, venue: { select: { name: true, type: true } },
      staffAssignments: { where: activeAssignment(staffId, now), select: { id: true }, take: 1 },
    },
    orderBy: { startAt: 'asc' },
  })

  return events
    // ends = start + duration; drop the ones already over
    .filter((e) => e.startAt.getTime() + e.durationMinutes * 60_000 >= now.getTime())
    .map((e) => ({
      id: e.id, name: e.name, venueName: e.venue.name, startAt: e.startAt, seated: e.venue.type === 'SEATED',
      // invitations can be sent from the app only for assigned events (super admins: any)
      assigned: e.staffAssignments.length > 0,
    }))
}

/**
 * May this staff member work the gate of this event at `at`? One query: the event (inside the gate-app
 * cutoff) with this staff member's active assignment joined in. App admins may work any gate-app event.
 */
/**
 * For invitations from the app: the event must be in the gate app and the caller assigned to it right
 * now. Super admins may use any event in the app.
 */
export const assertInvitationEvent = async (who: GateCaller, eventId: string) => {
  const now = new Date()
  const event = await prisma.event.findFirst({
    where: { id: eventId, ...gateEvents() },
    select: { id: true, staffAssignments: { where: activeAssignment(who.staffId, now), select: { id: true }, take: 1 } },
  })
  if (!event) throw new GateError('This event is not available in the gate app', 404)
  if (!who.superAdmin && event.staffAssignments.length === 0) throw new GateError('You are not assigned to this event', 403)
}

const assertGateAccess = async (staffId: string, role: StaffRole, eventId: string, at: Date) => {
  const event = await prisma.event.findFirst({
    where: { id: eventId, ...gateEvents() },
    select: {
      id: true,
      status: true,
      staffAssignments: { where: activeAssignment(staffId, at), select: { id: true }, take: 1 },
    },
  })
  if (!event) throw new GateError('This event is not available in the gate app', 404)
  if (role !== 'APP_ADMIN' && event.staffAssignments.length === 0) {
    throw new GateError('You are not assigned to this event', 403)
  }
  return event
}

async function touchDevice(deviceIdentifier: string, now: Date) {
  const device = await prisma.device.upsert({
    where: { deviceIdentifier },
    create: { deviceIdentifier, lastSeenAt: now },
    update: { lastSeenAt: now },
    select: { id: true, isActive: true, activatedAt: true },
  })
  if (!device.isActive || !device.activatedAt) {
    throw new GateError('Ask an administrator to activate device ' + device.id.slice(0, 12), 403)
  }
  return device
}

// ─── Offline guest list ─────────────────────────────────────────────────────

/**
 * How a QR code is stored on the phones. The phone hashes what its camera reads and looks the hash up,
 * so it can check tickets offline without holding the codes themselves: a lost phone can't be used to
 * make valid tickets (NFR-13).
 */
export const qrHash = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex')

// Changes are fetched from slightly before the phone's last sync time, so a ticket updated while the
// previous download was being read is never missed. Sending a row twice is harmless.
const SYNC_OVERLAP_MS = 5_000

/**
 * GET /api/gate/events/:eventId/manifest: the guest list the phone saves for offline scanning.
 * Without `since` it is the whole list; with it, only tickets changed since then (used at another gate,
 * refunded, voided, transferred to a new QR code, or newly sold). No prices (FR-APP-08).
 */
export const getEventManifest = async (staffId: string, role: StaffRole, eventId: string, since?: Date) => {
  // Taken before the read: the phone sends it back as `since` next time
  const generatedAt = new Date()
  const event = await assertGateAccess(staffId, role, eventId, generatedAt)

  const tickets = await prisma.ticket.findMany({
    where: { eventId, ...(since ? { updatedAt: { gt: new Date(since.getTime() - SYNC_OVERLAP_MS) } } : {}) },
    select: {
      id: true,
      qrToken: true,
      status: true,
      usedAt: true,
      attendeeName: true,
      ticketCategory: { select: { name: true } },
      seat: { select: { section: true, row: true, number: true } },
    },
  })

  // Guest invitations go on the same list, so the phone checks them offline exactly like tickets.
  // A cancelled one is sent as CANCELLED, so a phone that saved it before turns it away.
  const invitations = await prisma.invitation.findMany({
    where: { eventId, ...(since ? { updatedAt: { gt: new Date(since.getTime() - SYNC_OVERLAP_MS) } } : {}) },
    select: { id: true, qrToken: true, status: true, usedAt: true, guestName: true, group: true },
  })

  return {
    eventId,
    // A cancelled event turns every ticket away, also offline
    eventStatus: event.status,
    generatedAt,
    full: !since,
    tickets: [
      ...tickets.map((t) => ({
        id: t.id,
        qrHash: qrHash(t.qrToken),
        attendeeName: t.attendeeName,
        category: t.ticketCategory.name,
        ...(t.seat ? { seat: seatLabel(t.seat) } : {}),
        status: t.status as TicketStatus | InvitationStatus,
        usedAt: t.usedAt,
      })),
      ...invitations.map((i) => ({
        id: i.id,
        qrHash: qrHash(i.qrToken),
        attendeeName: i.guestName,
        category: invitationLabel(i.group),
        status: i.status as TicketStatus | InvitationStatus,
        usedAt: i.usedAt,
      })),
    ],
  }
}

// ─── Scanning ───────────────────────────────────────────────────────────────

/**
 * What the gate app gets back after a scan (same shape as ScanResponse in Scanner/src/api/types.ts).
 * Never any prices or money (FR-APP-08).
 */
export type ScanResponse =
  | { result: 'ACCEPTED'; attendeeName: string; category: string; seat?: string }
  | { result: 'REJECTED'; reason: ScanRejectReason; usedAt?: Date }

// Which ticket a check-in is about: the QR code that was scanned, or the ticket picked from the guest list
type TicketLookup = { method: 'QR'; code: string } | { method: 'MANUAL'; ticketId: string }

export interface ScanInput {
  staffId: string
  role: StaffRole
  clientScanId: string
  eventId: string
  code: string
  deviceIdentifier: string
}

export type CheckInInput = Omit<ScanInput, 'code'> & TicketLookup

// The ticket fields a scan needs: enough to decide, and to show the name, category and seat
const scanTicketSelect = {
  id: true,
  eventId: true,
  status: true,
  usedAt: true,
  attendeeName: true,
  event: { select: { status: true } },
  ticketCategory: { select: { name: true } },
  seat: { select: { section: true, row: true, number: true } },
} as const

type ScanTicket = Prisma.TicketGetPayload<{ select: typeof scanTicketSelect }>

const findTicket = (lookup: TicketLookup) =>
  prisma.ticket.findUnique({
    where: lookup.method === 'QR' ? { qrToken: lookup.code } : { id: lookup.ticketId },
    select: scanTicketSelect,
  })

// A readable seat label for the gate screen, e.g. "ORC-A-5" (section-row-number)
const seatLabel = (s: { section: string; row: string; number: number }) => `${s.section}-${s.row}-${s.number}`

const accepted = (t: ScanTicket): ScanResponse => ({
  result: 'ACCEPTED',
  attendeeName: t.attendeeName,
  category: t.ticketCategory.name,
  // standing tickets have no seat, so the field is left out
  ...(t.seat ? { seat: seatLabel(t.seat) } : {}),
})

const rejected = (reason: ScanRejectReason, ticket?: ScanTicket | null): ScanResponse => ({
  result: 'REJECTED',
  reason,
  // For "already used", also say when, so the gate can tell the guest
  ...(reason === 'ALREADY_USED' && ticket?.usedAt ? { usedAt: ticket.usedAt } : {}),
})

/**
 * Why this ticket cannot get in, checked in a fixed order; null means it may be admitted.
 * There is no TRANSFERRED_AWAY check: a transfer replaces the QR code and the old one is not kept,
 * so an old code finds no ticket and is answered INVALID.
 */
const rejectReasonFor = (t: ScanTicket, eventId: string): ScanRejectReason | null => {
  if (t.eventId !== eventId) return 'WRONG_EVENT'
  if (t.event.status === 'CANCELLED' || t.status === 'VOID') return 'EVENT_CANCELLED'
  if (t.status === 'REFUNDED') return 'REFUNDED'
  if (t.status === 'USED') return 'ALREADY_USED'
  return null
}

// ─── Guest invitations at the gate ──────────────────────────────────────────
// An invitation code is not a ticket, so it is looked up only when no ticket has that code (or id).
// The rules follow the ticket ones; its scans are saved with invitationId instead of ticketId.

const invitationLabel = (g: InvitationGroup) => (g === 'FAMILY' ? 'Family invitation' : 'Friends invitation')

const scanInvitationSelect = {
  id: true,
  eventId: true,
  status: true,
  usedAt: true,
  guestName: true,
  group: true,
  event: { select: { status: true } },
} as const

type ScanInvitation = Prisma.InvitationGetPayload<{ select: typeof scanInvitationSelect }>

const findInvitation = (lookup: TicketLookup) =>
  prisma.invitation.findUnique({
    where: lookup.method === 'QR' ? { qrToken: lookup.code } : { id: lookup.ticketId },
    select: scanInvitationSelect,
  })

const acceptedInvitation = (i: ScanInvitation): ScanResponse => ({
  result: 'ACCEPTED',
  attendeeName: i.guestName,
  category: invitationLabel(i.group),
})

const rejectedInvitation = (reason: ScanRejectReason, i?: ScanInvitation | null): ScanResponse => ({
  result: 'REJECTED',
  reason,
  ...(reason === 'ALREADY_USED' && i?.usedAt ? { usedAt: i.usedAt } : {}),
})

const invitationRejectReason = (i: ScanInvitation, eventId: string): ScanRejectReason | null => {
  if (i.eventId !== eventId) return 'WRONG_EVENT'
  if (i.event.status === 'CANCELLED') return 'EVENT_CANCELLED'
  if (i.status === 'CANCELLED') return 'INVITATION_CANCELLED'
  if (i.status === 'USED') return 'ALREADY_USED'
  return null
}

type BaseRecord = Omit<Prisma.ScanRecordUncheckedCreateInput, 'result' | 'rejectReason' | 'isConflict' | 'ticketId' | 'invitationId'>

/** Admit an invitation online, exactly once, with the same "only if still VALID" update as tickets. */
const checkInInvitation = async (inv: ScanInvitation, eventId: string, record: BaseRecord, now: Date): Promise<ScanResponse> => {
  const base = { ...record, ticketId: null, invitationId: inv.id }
  const reason = invitationRejectReason(inv, eventId)
  if (reason) {
    await prisma.scanRecord.create({ data: { ...base, result: 'REJECTED', rejectReason: reason } })
    return rejectedInvitation(reason, inv)
  }
  const admitted = await prisma.$transaction(async (tx) => {
    await guardTx(tx)
    const { count } = await tx.invitation.updateMany({ where: { id: inv.id, status: 'VALID' }, data: { status: 'USED', usedAt: now } })
    const won = count === 1
    await tx.scanRecord.create({ data: { ...base, result: won ? 'ACCEPTED' : 'REJECTED', rejectReason: won ? null : 'ALREADY_USED' } })
    return won
  })
  if (admitted) return acceptedInvitation(inv)
  const used = await prisma.invitation.findUnique({ where: { id: inv.id }, select: scanInvitationSelect })
  return rejectedInvitation('ALREADY_USED', used)
}

/** Record an invitation the phone let in or turned away offline (see saveOfflineScan). */
const saveOfflineInvitationScan = async (
  scan: OfflineScan, inv: ScanInvitation, record: BaseRecord, scannedAt: Date,
): Promise<OfflineScanOutcome> => {
  const base = { ...record, ticketId: null, invitationId: inv.id }
  if (scan.localResult === 'REJECTED') {
    await prisma.scanRecord.create({ data: { ...base, result: 'REJECTED', rejectReason: scan.localReason ?? 'INVALID' } })
    return { clientScanId: scan.clientScanId, status: 'SAVED', result: 'REJECTED', conflict: false }
  }
  const conflictReason = await prisma.$transaction(async (tx) => {
    await guardTx(tx)
    let reason = invitationRejectReason(inv, scan.eventId)
    if (!reason) {
      const { count } = await tx.invitation.updateMany({ where: { id: inv.id, status: 'VALID' }, data: { status: 'USED', usedAt: scannedAt } })
      if (count === 0) reason = 'ALREADY_USED'
    }
    await tx.scanRecord.create({ data: { ...base, result: 'ACCEPTED', rejectReason: reason, isConflict: reason !== null } })
    return reason
  })
  return { clientScanId: scan.clientScanId, status: 'SAVED', result: 'ACCEPTED', conflict: conflictReason !== null }
}

/**
 * Answer a scan that was already saved, by rebuilding its result from the saved record.
 * The app re-sends a scan after a network error; the second copy must change nothing.
 */
const replayScan = async (clientScanId: string, staffId: string): Promise<ScanResponse> => {
  const record = await prisma.scanRecord.findUniqueOrThrow({
    where: { clientScanId },
    select: { staffId: true, result: true, rejectReason: true, ticket: { select: scanTicketSelect }, invitation: { select: scanInvitationSelect } },
  })
  // Scan ids are made on each device, so another staff member using the same id is a mistake.
  // Refuse it instead of showing them someone else's scan.
  if (record.staffId !== staffId) throw new GateError('This scan id has already been used', 409)

  if (record.invitation) {
    return record.result === 'ACCEPTED' ? acceptedInvitation(record.invitation) : rejectedInvitation(record.rejectReason ?? 'INVALID', record.invitation)
  }
  if (record.result === 'ACCEPTED' && record.ticket) return accepted(record.ticket)
  return rejected(record.rejectReason ?? 'INVALID', record.ticket)
}

// True when the insert failed because this clientScanId is already in scan_records (unique column)
const isDuplicateScanId = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/**
 * Admit a ticket online, by QR code or from the guest list (method MANUAL, FR-APP-25).
 * Every attempt, accepted or rejected, is saved in scan_records (FR-APP-15).
 */
export const checkIn = async (input: CheckInInput): Promise<ScanResponse> => {
  const { staffId, role, clientScanId, eventId, deviceIdentifier } = input
  const now = new Date()

  // 1. Permission: scanners need an active assignment to this event; app admins can scan any gate-app event
  await assertGateAccess(staffId, role, eventId, now)

  // 2. Same scan sent again (after a network error): give the same answer and change nothing
  const previous = await prisma.scanRecord.findUnique({ where: { clientScanId }, select: { id: true } })
  if (previous) return replayScan(clientScanId, staffId)

  // 3. The device that scanned
  const device = await touchDevice(deviceIdentifier, now)

  // 4. Find the ticket (or, failing that, a guest invitation) and decide
  const ticket = await findTicket(input)
  const invitation = ticket ? null : await findInvitation(input)
  const reason = ticket ? rejectReasonFor(ticket, eventId) : 'INVALID'

  // The scan record, without its result yet (filled in below)
  const record = {
    clientScanId,
    eventId,
    ticketId: ticket?.id ?? null,
    scannedCode: input.method === 'QR' ? input.code : null,
    staffId,
    deviceId: device.id,
    method: input.method,
    scannedAt: now,
    recordedOffline: false,
  }

  try {
    if (invitation) return await checkInInvitation(invitation, eventId, record, now)

    // 5a. Rejected: just save the record
    if (reason || !ticket) {
      const finalReason = reason ?? 'INVALID'
      await prisma.scanRecord.create({ data: { ...record, result: 'REJECTED', rejectReason: finalReason } })
      return rejected(finalReason, ticket)
    }

    // 5b. Looks valid: admit it EXACTLY ONCE, even if two gates scan the same QR at the same moment.
    // The update only changes the ticket if it is still VALID. The database runs the two updates one
    // after the other, so the second one finds status USED and changes nothing (count 0).
    // The ticket update and the scan record are saved together, or not at all.
    const admitted = await prisma.$transaction(async (tx) => {
      await guardTx(tx)
      const { count } = await tx.ticket.updateMany({
        where: { id: ticket.id, status: 'VALID' },
        data: { status: 'USED', usedAt: now },
      })
      const won = count === 1
      await tx.scanRecord.create({
        data: { ...record, result: won ? 'ACCEPTED' : 'REJECTED', rejectReason: won ? null : 'ALREADY_USED' },
      })
      return won
    })

    if (admitted) return accepted(ticket)

    // Another gate admitted it a moment before us; read the time it was used
    const used = await prisma.ticket.findUnique({ where: { id: ticket.id }, select: scanTicketSelect })
    return rejected('ALREADY_USED', used)
  } catch (error) {
    // Two copies of the same scan arrived at the same time and the other copy was saved first.
    // Our transaction was rolled back, so nothing changed twice; answer with the saved result.
    if (isDuplicateScanId(error)) return replayScan(clientScanId, staffId)
    throw error
  }
}

/** POST /api/gate/scan: check a QR code at the gate and admit the ticket if it is valid. */
export const scanTicket = (input: ScanInput) => checkIn({ ...input, method: 'QR' })

// ─── Offline sync ───────────────────────────────────────────────────────────

/** A scan the phone made while it had no connection, decided from its saved guest list. */
export type OfflineScan = {
  clientScanId: string
  eventId: string
  // When the phone made it. The ticket's usedAt is set to this, not to the upload time.
  scannedAt: Date
  // What the phone showed at the gate
  localResult: ScanResult
  localReason?: ScanRejectReason
} & TicketLookup

export interface OfflineSyncInput {
  staffId: string
  role: StaffRole
  deviceIdentifier: string
  scans: OfflineScan[]
}

/**
 * The outcome of one uploaded scan.
 * - SAVED: recorded now. DUPLICATE: an earlier upload already recorded it.
 * - REFUSED: not recorded (for example, no access to the event at the time of the scan).
 *   Retrying won't help, so the phone drops it from its queue and reports it.
 * `conflict` marks an admission the server would have refused: the ticket was already used at another
 * gate, refunded, cancelled or moved to a new QR code before this phone let the guest in (FR-APP-27).
 */
export type OfflineScanOutcome =
  | { clientScanId: string; status: 'SAVED' | 'DUPLICATE'; result: ScanResult; conflict: boolean }
  | { clientScanId: string; status: 'REFUSED'; message: string }

// A phone clock may run a little fast; a scan is never recorded later than its upload
const notInFuture = (at: Date, now: Date) => (at.getTime() > now.getTime() ? now : at)

/**
 * POST /api/gate/scans/sync: record the scans a phone made offline, once it is back online.
 *
 * The phone already decided at the gate, so this records what happened rather than deciding again:
 * - Turned away offline: saved as REJECTED. The ticket is not touched, because the guest did not get in;
 *   if their ticket was in fact valid they can be scanned again.
 * - Let in offline: the ticket is marked USED at the time of the scan, exactly once, with the same
 *   "only if still VALID" update as online scanning. If it was no longer valid, the scan is still saved
 *   as ACCEPTED (the guest is inside) and flagged isConflict for the admin to review.
 * Scans are handled oldest first, so the first admission of a ticket is the one that counts.
 * Uploading the same batch again changes nothing: clientScanId is unique.
 */
export const syncOfflineScans = async ({ staffId, role, deviceIdentifier, scans }: OfflineSyncInput): Promise<OfflineScanOutcome[]> => {
  const now = new Date()
  const ordered = [...scans].sort((a, b) => a.scannedAt.getTime() - b.scannedAt.getTime())

  // Scans already recorded by an earlier upload (one query for the whole batch)
  const saved = await prisma.scanRecord.findMany({
    where: { clientScanId: { in: ordered.map((s) => s.clientScanId) } },
    select: { clientScanId: true, staffId: true, result: true, isConflict: true },
  })
  const savedById = new Map(saved.map((r) => [r.clientScanId, r]))

  const device = await touchDevice(deviceIdentifier, now)
  const outcomes = new Map<string, OfflineScanOutcome>()

  for (const scan of ordered) {
    const { clientScanId } = scan
    const previous = savedById.get(clientScanId)
    if (previous) {
      outcomes.set(clientScanId, previous.staffId === staffId
        ? { clientScanId, status: 'DUPLICATE', result: previous.result, conflict: previous.isConflict }
        : { clientScanId, status: 'REFUSED', message: 'This scan id has already been used' })
      continue
    }

    const scannedAt = notInFuture(scan.scannedAt, now)
    try {
      // Access is judged at the time of the scan: the assignment had to be active then
      await assertGateAccess(staffId, role, scan.eventId, scannedAt)
      outcomes.set(clientScanId, await saveOfflineScan(scan, scannedAt, staffId, device.id))
    } catch (error) {
      if (error instanceof GateError) {
        outcomes.set(clientScanId, { clientScanId, status: 'REFUSED', message: error.message })
      } else if (isDuplicateScanId(error)) {
        // The same scan arrived twice at once and the other copy was saved first
        outcomes.set(clientScanId, { clientScanId, status: 'DUPLICATE', result: scan.localResult, conflict: false })
      } else {
        throw error
      }
    }
  }

  // Answer in the order the phone sent them
  return scans.map((s) => outcomes.get(s.clientScanId)!)
}

const saveOfflineScan = async (scan: OfflineScan, scannedAt: Date, staffId: string, deviceId: string): Promise<OfflineScanOutcome> => {
  const { clientScanId, eventId } = scan
  const ticket = await findTicket(scan)
  const invitation = ticket ? null : await findInvitation(scan)
  const record = {
    clientScanId,
    eventId,
    ticketId: ticket?.id ?? null,
    scannedCode: scan.method === 'QR' ? scan.code : null,
    staffId,
    deviceId,
    method: scan.method as ScanMethod,
    scannedAt,
    recordedOffline: true,
  }

  if (invitation) return saveOfflineInvitationScan(scan, invitation, record, scannedAt)

  // Turned away at the gate: record why, and leave the ticket as it is
  if (scan.localResult === 'REJECTED') {
    await prisma.scanRecord.create({ data: { ...record, result: 'REJECTED', rejectReason: scan.localReason ?? 'INVALID' } })
    return { clientScanId, status: 'SAVED', result: 'REJECTED', conflict: false }
  }

  // Let in, but the code matches no ticket now (its ticket was transferred and given a new code)
  if (!ticket) {
    await prisma.scanRecord.create({ data: { ...record, result: 'ACCEPTED', rejectReason: 'INVALID', isConflict: true } })
    return { clientScanId, status: 'SAVED', result: 'ACCEPTED', conflict: true }
  }

  const conflictReason = await prisma.$transaction(async (tx) => {
    await guardTx(tx)
    let reason = rejectReasonFor(ticket, eventId)
    if (!reason) {
      const { count } = await tx.ticket.updateMany({
        where: { id: ticket.id, status: 'VALID' },
        data: { status: 'USED', usedAt: scannedAt },
      })
      // Another gate admitted it between our read and this update
      if (count === 0) reason = 'ALREADY_USED'
    }
    await tx.scanRecord.create({
      data: { ...record, result: 'ACCEPTED', rejectReason: reason, isConflict: reason !== null },
    })
    return reason
  })
  return { clientScanId, status: 'SAVED', result: 'ACCEPTED', conflict: conflictReason !== null }
}
