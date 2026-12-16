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
import { protectGate } from './gate.middleware'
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
router.get('/events/:eventId/manifest', protectGate, scanLimiter, manifestHandler)

// POST /api/gate/scan: check a QR code at the gate and admit the ticket
router.post('/scan', protectGate, scanLimiter, scanHandler)

// POST /api/gate/admit: admit a guest picked from the guest list (method MANUAL)
router.post('/admit', protectGate, scanLimiter, validate(manualAdmitSchema), manualAdmitHandler)

// POST /api/gate/scans/sync: upload the scans the phone made offline
router.post('/scans/sync', protectGate, scanLimiter, validate(offlineSyncSchema), syncHandler)

export default router
