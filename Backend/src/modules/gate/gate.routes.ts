import { Router } from 'express'
import {
  eventsHandler,
  loginHandler,
  manifestHandler,
  manualAdmitHandler,
  meHandler,
  scanHandler,
  syncHandler,
} from './gate.controller'
import { protectGate, requireAbility } from './gate.middleware'
import * as invitations from './gate.invitations'
import { manualAdmitSchema, offlineSyncSchema } from './gate.schemas'
import { validate } from '../../middleware/validate.middleware'
import { gateLoginLimiter, scanLimiter } from '../../middleware/rateLimit.middleware'

const router = Router()

// GET /api/gate/ping: just checks the gate module is connected
router.get('/ping', (_req, res) => {
  res.json({ message: 'gate module is alive' })
})

// POST /api/gate/login: limited against password guessing
router.post('/login', gateLoginLimiter, loginHandler)

// Signed-in routes are not under the general per-IP limit (see app.ts): many phones at one venue share
// an IP. scanLimiter counts per staff member instead, so it comes after protectGate.

// GET /api/gate/me: the logged-in staff member (the app checks its saved token with this)
router.get('/me', protectGate, scanLimiter, meHandler)

// GET /api/gate/events: the events this staff member can scan
router.get('/events', protectGate, scanLimiter, eventsHandler)

// GET /api/gate/events/:eventId/manifest: the guest list the phone saves for offline scanning
router.get('/events/:eventId/manifest', protectGate, scanLimiter, requireAbility('SCAN', 'GUEST_LIST'), manifestHandler)

// POST /api/gate/scan: check a QR code at the gate and admit the ticket
router.post('/scan', protectGate, scanLimiter, requireAbility('SCAN'), scanHandler)

// POST /api/gate/admit: admit a guest picked from the guest list (method MANUAL)
router.post('/admit', protectGate, scanLimiter, requireAbility('GUEST_LIST'), validate(manualAdmitSchema), manualAdmitHandler)

// POST /api/gate/scans/sync: upload the scans the phone made offline
router.post('/scans/sync', protectGate, scanLimiter, requireAbility('SCAN', 'GUEST_LIST'), validate(offlineSyncSchema), syncHandler)

// Guest invitations from the app: same limit and guest list as the console (gate.invitations.ts).
// Online only: the server checks the shared limit and sends the email.
router.get('/events/:eventId/invitations', protectGate, scanLimiter, requireAbility('SEND_INVITATIONS', 'RESEND_INVITATIONS'), invitations.listHandler)
router.post('/events/:eventId/invitations', protectGate, scanLimiter, requireAbility('SEND_INVITATIONS'), invitations.sendHandler)
router.post('/invitations/:id/resend', protectGate, scanLimiter, requireAbility('RESEND_INVITATIONS'), invitations.resendHandler)

export default router
