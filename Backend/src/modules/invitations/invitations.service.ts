// Guest invitations: free, named passes the organiser sends from the console, up to a set number per
// event. Each one is emailed with its own QR code and is checked at the gate like a ticket (see
// gate.service.ts). Invitations don't use ticket capacity: the venue layout gets its own invitation
// area later, so for now the organiser makes sure the venue has room.
import { type InvitationGroup, Prisma } from '@prisma/client'
import prisma from '../../config/db'
import { guardTx } from '../../utils/guardTx'
import { newQrToken } from '../tickets/tickets.service'
import { getVenueCategories, invitationAreaOf } from '../venues/venues.service'
import { sendInvitationEmail } from './invitation-mail'

export class InvitationError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

/** Who is sending: a website admin (console) or a scanner app admin (app). Both share one limit. */
export type Sender = { userId: string } | { staffId: string }
const byUser = (s: Sender | string): Sender => (typeof s === 'string' ? { userId: s } : s)

const audit = (sender: Sender | string, action: string, entityId: string, details?: object) => {
  const who = byUser(sender)
  return prisma.auditLog.create({
    data: {
      ...('userId' in who ? { actorUserId: who.userId } : { actorStaffId: who.staffId }),
      action, entityType: 'Invitation', entityId, details: details as Prisma.InputJsonValue,
    },
  })
}

// A batch is sent in one request and each email goes out before the answer, so keep it small enough
// that the console never waits long. Bigger guest lists are added in several batches.
export const MAX_BATCH = 50
export const MAX_QUOTA = 10_000

const GROUPS: InvitationGroup[] = ['FAMILY', 'FRIENDS']
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Every invitation that is not cancelled counts against the quota, also the ones already used
const counted = { status: { not: 'CANCELLED' } } as const

const invitationSelect = {
  id: true, guestName: true, guestEmail: true, group: true, status: true,
  usedAt: true, cancelledAt: true, emailedAt: true, emailError: true, createdAt: true,
  sentBy: { select: { fullName: true } },
  sentByStaff: { select: { fullName: true } },
} as const

const editableEvent = async (eventId: string) => {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true, status: true, startAt: true, venue: { select: { slug: true } } } })
  if (!event) throw new InvitationError('Event not found', 404)
  return event
}

// The venue's area kept for invited guests (e.g. Family & Friends), or null when it has none.
// Its places are the most invitations an event there can have.
const invitationArea = async (venueSlug?: string) => (venueSlug ? invitationAreaOf(await getVenueCategories(venueSlug)) : null)

// Late guests still arrive after the start, so invitations can be sent until 12 hours after it
const INVITE_UNTIL_MS = 12 * 60 * 60 * 1000

const assertCanInvite = (event: { status: string; startAt: Date }) => {
  if (event.status === 'CANCELLED') throw new InvitationError('This event is cancelled, so no invitations can be sent')
  if (event.startAt.getTime() + INVITE_UNTIL_MS <= Date.now()) throw new InvitationError('This event has already taken place')
}

/** GET /api/admin/events/:id/invitations: the quota, how much of it is used, and every invitation. */
export const listInvitations = async (eventId: string) => {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      id: true, name: true, status: true, startAt: true, invitationQuota: true,
      venue: { select: { slug: true } },
      invitations: { select: invitationSelect, orderBy: { createdAt: 'desc' } },
    },
  })
  if (!event) throw new InvitationError('Event not found', 404)
  const area = await invitationArea(event.venue?.slug)
  const live = event.invitations.filter((i) => i.status !== 'CANCELLED')
  return {
    event: { id: event.id, name: event.name, status: event.status, startAt: event.startAt },
    quota: event.invitationQuota,
    sent: live.length,
    remaining: Math.max(0, event.invitationQuota - live.length),
    checkedIn: live.filter((i) => i.status === 'USED').length,
    byGroup: Object.fromEntries(GROUPS.map((g) => [g, live.filter((i) => i.group === g).length])),
    invitations: event.invitations,
    // where invited guests stand, and how many it holds (the limit can't go above it)
    area,
  }
}

/** PUT /api/admin/events/:id/invitations/quota: how many invitations this event may have. */
export const setQuota = async (adminId: string, eventId: string, body: Record<string, unknown>) => {
  const quota = Number(body.quota)
  if (!Number.isInteger(quota) || quota < 0 || quota > MAX_QUOTA) {
    throw new InvitationError(`Enter a whole number of invitations from 0 to ${MAX_QUOTA.toLocaleString('en-US')}`)
  }
  const event = await editableEvent(eventId)
  const area = await invitationArea(event.venue?.slug)
  if (area && quota > area.capacity) {
    throw new InvitationError(`The ${area.label} area holds ${area.capacity.toLocaleString('en-US')} people, so the limit can be at most ${area.capacity.toLocaleString('en-US')}.`)
  }
  await prisma.$transaction(async (tx) => {
    await guardTx(tx)
    // Same lock as sending, so the quota can't drop below what a batch being sent right now adds
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`
    const sent = await tx.invitation.count({ where: { eventId, ...counted } })
    if (quota < sent) {
      throw new InvitationError(`${sent} invitations have already been sent. Cancel some first, or set the limit to at least ${sent}.`)
    }
    await tx.event.update({ where: { id: eventId }, data: { invitationQuota: quota } })
  })
  await audit(adminId, 'INVITATION_QUOTA_SET', eventId, { quota })
  return listInvitations(eventId)
}

type GuestInput = { guestName: string; guestEmail: string; group: InvitationGroup }

const parseGuests = (body: Record<string, unknown>): GuestInput[] => {
  const raw = body.guests
  if (!Array.isArray(raw) || raw.length === 0) throw new InvitationError('Add at least one guest')
  if (raw.length > MAX_BATCH) throw new InvitationError(`Send up to ${MAX_BATCH} invitations at a time`)
  return raw.map((g, i) => {
    const row = (g ?? {}) as Record<string, unknown>
    const at = raw.length > 1 ? ` (guest ${i + 1})` : ''
    const guestName = String(row.name ?? '').trim().replace(/\s+/g, ' ')
    const guestEmail = String(row.email ?? '').trim().toLowerCase()
    const group = String(row.group ?? '').toUpperCase() as InvitationGroup
    if (guestName.length < 2 || guestName.length > 200) throw new InvitationError(`Enter the guest's full name${at}`)
    if (!EMAIL.test(guestEmail) || guestEmail.length > 255) throw new InvitationError(`Enter a valid email address${at}`)
    if (!GROUPS.includes(group)) throw new InvitationError(`Choose Family or Friends${at}`)
    return { guestName, guestEmail, group }
  })
}

// Sends one invitation and records the outcome on it, so the console shows which emails failed
const deliver = async (id: string) => {
  try {
    await sendInvitationEmail(id)
    await prisma.invitation.update({ where: { id }, data: { emailedAt: new Date(), emailError: null } })
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300)
    console.error(`Invitation email for ${id} failed:`, message)
    await prisma.invitation.update({ where: { id }, data: { emailError: message } }).catch(() => undefined)
  }
}

/**
 * POST /api/admin/events/:id/invitations: invite one or more guests and email each their QR code.
 * The whole batch is checked against the quota under a lock on the event row, so two admins sending
 * at the same moment can never go past the limit together.
 */
export const sendInvitations = async (sender: Sender | string, eventId: string, body: Record<string, unknown>) => {
  const from = byUser(sender)
  const sentBy = 'userId' in from ? { sentById: from.userId } : { sentByStaffId: from.staffId }
  const guests = parseGuests(body)
  const event = await editableEvent(eventId)
  assertCanInvite(event)

  const ids = await prisma.$transaction(async (tx) => {
    await guardTx(tx)
    const [locked] = await tx.$queryRaw<{ invitation_quota: number }[]>`
      SELECT invitation_quota FROM events WHERE id = ${eventId}::uuid FOR UPDATE`
    const quota = locked?.invitation_quota ?? 0
    if (quota === 0) throw new InvitationError('Set how many invitations this event may have first')
    const sent = await tx.invitation.count({ where: { eventId, ...counted } })
    const left = quota - sent
    if (guests.length > left) {
      throw new InvitationError(left <= 0
        ? `All ${quota} invitations have been sent. Raise the limit to invite more guests.`
        : `Only ${left} of ${quota} invitations are left, and this batch has ${guests.length}.`)
    }
    const created: string[] = []
    for (const g of guests) {
      const row = await tx.invitation.create({ data: { ...g, eventId, qrToken: newQrToken(), ...sentBy }, select: { id: true } })
      created.push(row.id)
    }
    return created
  })

  await audit(from, 'INVITATIONS_SENT', eventId, { count: ids.length, groups: guests.map((g) => g.group), from: 'userId' in from ? 'website' : 'app' })
  for (const id of ids) await deliver(id)
  return listInvitations(eventId)
}

export const findInvitation = async (id: string) => {
  const inv = await prisma.invitation.findUnique({
    where: { id },
    select: { id: true, eventId: true, status: true, event: { select: { status: true, startAt: true } } },
  })
  if (!inv) throw new InvitationError('Invitation not found', 404)
  return inv
}

/** POST /api/admin/invitations/:id/resend: email the same QR code again (the code does not change). */
export const resendInvitation = async (sender: Sender | string, id: string) => {
  const inv = await findInvitation(id)
  if (inv.status === 'CANCELLED') throw new InvitationError('This invitation was cancelled')
  assertCanInvite(inv.event)
  await deliver(id)
  const after = await prisma.invitation.findUniqueOrThrow({ where: { id }, select: { emailError: true } })
  if (after.emailError) throw new InvitationError('The email could not be sent. Check the address and try again.', 502)
  await audit(sender, 'INVITATION_RESENT', id)
  return listInvitations(inv.eventId)
}

/**
 * POST /api/admin/invitations/:id/cancel: the code stops working at every gate (phones pick it up on
 * their next sync) and the place goes back into the quota. A guest already inside stays checked in.
 */
export const cancelInvitation = async (adminId: string, id: string) => {
  const inv = await findInvitation(id)
  if (inv.status === 'USED') throw new InvitationError('This guest has already been checked in')
  if (inv.status === 'CANCELLED') return listInvitations(inv.eventId)
  const { count } = await prisma.invitation.updateMany({
    where: { id, status: 'VALID' },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  })
  // Scanned at the gate a moment ago
  if (count === 0) throw new InvitationError('This guest has already been checked in')
  await audit(adminId, 'INVITATION_CANCELLED', id)
  return listInvitations(inv.eventId)
}

/**
 * GET /api/admin/invitations/events: the events an admin can invite guests to, with how much of each
 * limit is used. For admins who have Invitations but not Events in the console.
 */
export const listInvitationEvents = async () => {
  const events = await prisma.event.findMany({
    where: { status: { not: 'CANCELLED' }, startAt: { gt: new Date(Date.now() - INVITE_UNTIL_MS) } },
    select: {
      id: true, name: true, status: true, startAt: true, invitationQuota: true, images: true,
      venue: { select: { name: true, city: true } },
      _count: { select: { invitations: { where: counted } } },
    },
    orderBy: { startAt: 'asc' },
  })
  return events.map(({ _count, ...e }) => ({ ...e, sent: _count.invitations }))
}
