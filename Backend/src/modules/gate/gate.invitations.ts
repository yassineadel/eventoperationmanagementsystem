// Guest invitations from the scanner app, for app admins a super admin allowed to send or resend them.
// They use the same service as the console, so the app and the website share one limit per event and
// one guest list. Only events the admin is assigned to (super admins: any event in the app).
import type { Request, Response } from 'express'
import { InvitationError, findInvitation, listInvitations, resendInvitation, sendInvitations } from '../invitations/invitations.service'
import { GateError, assertInvitationEvent } from './gate.service'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const run = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    res.status(okStatus).json(await fn(req))
  } catch (error) {
    if (error instanceof GateError || error instanceof InvitationError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    console.error(error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}

const idParam = (req: Request, name: string) => {
  const value = req.params[name]
  if (typeof value !== 'string' || !UUID.test(value)) throw new GateError(`${name} must be a valid id`, 400)
  return value
}

// What the phone shows: the same counts as the console, without who sent each one on the website
const forApp = (list: Awaited<ReturnType<typeof listInvitations>>) => ({
  ...list,
  invitations: list.invitations.map(({ sentBy, sentByStaff, ...i }) => ({ ...i, sentFrom: sentByStaff ? 'APP' : 'WEBSITE' })),
})

/** GET /api/gate/events/:eventId/invitations */
export const listHandler = run(async (req) => {
  const eventId = idParam(req, 'eventId')
  await assertInvitationEvent(req.gate!, eventId)
  return forApp(await listInvitations(eventId))
})

/** POST /api/gate/events/:eventId/invitations  body: { guests: [{ name, email, group }] } */
export const sendHandler = run(async (req) => {
  const eventId = idParam(req, 'eventId')
  await assertInvitationEvent(req.gate!, eventId)
  return forApp(await sendInvitations({ staffId: req.gate!.staffId }, eventId, (req.body ?? {}) as Record<string, unknown>))
}, 201)

/** POST /api/gate/invitations/:id/resend */
export const resendHandler = run(async (req) => {
  const id = idParam(req, 'id')
  const inv = await findInvitation(id)
  await assertInvitationEvent(req.gate!, inv.eventId)
  return forApp(await resendInvitation({ staffId: req.gate!.staffId }, id))
})
