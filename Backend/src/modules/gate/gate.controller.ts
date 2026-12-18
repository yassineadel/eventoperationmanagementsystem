import { Request, Response } from 'express'
import {
  GateError,
  checkIn,
  getAssignedEvents,
  getEventManifest,
  getStaff,
  login,
  scanTicket,
  syncOfflineScans,
} from './gate.service'
import { manifestQuerySchema } from './gate.schemas'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// A non-empty string no longer than max (the database column size), so bad input gets a 400, not a 500
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max

// POST /api/gate/login  body: { username, password }
export const loginHandler = async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body ?? {}
    // Must be non-empty strings (an object here would reach the Prisma query)
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      res.status(400).json({ message: 'Username and password are required' })
      return
    }
    const result = await login(username, password, req.get('X-Device-Id'))
    res.json(result)
  } catch (error) {
    if (error instanceof GateError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    console.error(error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}

// GET /api/gate/me  (needs protectGate): who is logged in
export const meHandler = async (req: Request, res: Response) => {
  try {
    const staff = await getStaff(req.gate!.staffId)
    res.json({ staff })
  } catch (error) {
    if (error instanceof GateError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    console.error(error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}

// GET /api/gate/events  (needs protectGate): the events this staff member can scan
export const eventsHandler = async (req: Request, res: Response) => {
  try {
    const events = await getAssignedEvents(req.gate!.staffId, req.gate!.role)
    res.json({ events })
  } catch (error) {
    console.error(error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}

// POST /api/gate/scan  (needs protectGate)  header: X-Device-Id  body: { clientScanId, eventId, code }
export const scanHandler = async (req: Request, res: Response) => {
  try {
    const { clientScanId, eventId, code } = req.body ?? {}
    const deviceIdentifier = req.get('X-Device-Id')

    // Check the input first (sizes match the database columns)
    if (!isText(deviceIdentifier, 255)) {
      res.status(400).json({ message: 'The X-Device-Id header is required' })
      return
    }
    if (!isText(clientScanId, 100)) {
      res.status(400).json({ message: 'clientScanId must be a text of at most 100 characters' })
      return
    }
    if (typeof eventId !== 'string' || !UUID.test(eventId)) {
      res.status(400).json({ message: 'eventId must be a valid id' })
      return
    }
    if (!isText(code, 512)) {
      res.status(400).json({ message: 'code must be a text of at most 512 characters' })
      return
    }

    const result = await scanTicket({
      staffId: req.gate!.staffId,
      role: req.gate!.role,
      clientScanId,
      eventId,
      code,
      deviceIdentifier,
    })
    res.json(result)
  } catch (error) {
    if (error instanceof GateError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    console.error(error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}

// Send a GateError's own status and message; anything else is a 500 with a generic message
const fail = (res: Response, error: unknown) => {
  if (error instanceof GateError) {
    res.status(error.status).json({ message: error.message })
    return
  }
  console.error(error)
  res.status(500).json({ message: 'Something went wrong' })
}

// The phone's id from the X-Device-Id header, or null after answering 400
const deviceIdOf = (req: Request, res: Response) => {
  const deviceIdentifier = req.get('X-Device-Id')
  if (isText(deviceIdentifier, 255)) return deviceIdentifier
  res.status(400).json({ message: 'The X-Device-Id header is required' })
  return null
}

// GET /api/gate/events/:eventId/manifest?since=  (needs protectGate): the guest list for offline scanning
export const manifestHandler = async (req: Request, res: Response) => {
  try {
    const eventId = req.params['eventId']
    if (typeof eventId !== 'string' || !UUID.test(eventId)) {
      res.status(400).json({ message: 'eventId must be a valid id' })
      return
    }
    const query = manifestQuerySchema.safeParse(req.query)
    if (!query.success) {
      res.status(400).json({ message: 'since must be a date and time, as sent back by the last download' })
      return
    }
    res.json(await getEventManifest(req.gate!.staffId, req.gate!.role, eventId, query.data.since))
  } catch (error) {
    fail(res, error)
  }
}

// POST /api/gate/scans/sync  (needs protectGate, validate(offlineSyncSchema))  header: X-Device-Id
export const syncHandler = async (req: Request, res: Response) => {
  try {
    const deviceIdentifier = deviceIdOf(req, res)
    if (!deviceIdentifier) return
    const results = await syncOfflineScans({
      staffId: req.gate!.staffId,
      role: req.gate!.role,
      deviceIdentifier,
      scans: req.body.scans,
    })
    res.json({ results })
  } catch (error) {
    fail(res, error)
  }
}

// POST /api/gate/admit  (needs protectGate, validate(manualAdmitSchema))  header: X-Device-Id
export const manualAdmitHandler = async (req: Request, res: Response) => {
  try {
    const deviceIdentifier = deviceIdOf(req, res)
    if (!deviceIdentifier) return
    const { clientScanId, eventId, ticketId } = req.body
    res.json(await checkIn({
      staffId: req.gate!.staffId,
      role: req.gate!.role,
      clientScanId,
      eventId,
      deviceIdentifier,
      method: 'MANUAL',
      ticketId,
    }))
  } catch (error) {
    fail(res, error)
  }
}
