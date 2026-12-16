import { Request, Response } from 'express'
import {
  listEvents,
  listEventsForAdmin,
  EVENT_STATUSES,
  EventStatusFilter,
  SORTS,
  SortOrder,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
  publishEvent,
  ListingQuery
} from './events.service'
import { sendCachedJson } from '../../utils/publicCache'

// Public pages are the same for every visitor, so they are served from memory for a few seconds
// (utils/publicCache.ts). The event page shows "N remaining", so it stays fresher than the list.
const LISTING_TTL_MS = 15_000
const EVENT_TTL_MS = 5_000

/**
 * Public events listing: search, filters, sorting and pages
 * GET /api/events?q=jazz&category=concerts&city=cairo&from=2026-11-01&to=2026-11-30&price=paid&sort=price-low&page=2
 */
export const getEvents = async (req: Request, res: Response) => {
  try {
    // A query value can arrive as one string or, if repeated, a list: normalise both
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
    const list = (v: unknown) => (Array.isArray(v) ? v : [v]).map(str).filter((x): x is string => !!x)

    const price = req.query.price === 'free' || req.query.price === 'paid' ? req.query.price : undefined
    const sortParam = str(req.query.sort)
    const sort = SORTS.includes(sortParam as SortOrder) ? (sortParam as SortOrder) : undefined

    const query: ListingQuery = {
      q: str(req.query.q),
      // order doesn't change the result, so sorting lets ?category=a&category=b share a cache entry
      categories: [...new Set(list(req.query.category))].sort(),
      city: str(req.query.city),
      from: str(req.query.from),
      to: str(req.query.to),
      price,
      sort,
      page: Number(req.query.page) || 1,
      featured: req.query.featured === 'true' || req.query.featured === '1',
    }
    await sendCachedJson(req, res, `events:${JSON.stringify(query)}`, LISTING_TTL_MS, () => listEvents(query))
  } catch (error: any) {
    res.status(500).json({ message: error.message })
  }
}

/**
 * Get a single event by id
 * GET /api/events/:id
 */
export const getEvent = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string
    await sendCachedJson(req, res, `event:${id}`, EVENT_TTL_MS, () => getEventById(id))
  } catch (error: any) {
    res.status(404).json({ message: error.message })
  }
}

/**
 * Create a new event
 * POST /api/events
 */
export const create = async (req: Request, res: Response) => {
  try {
    const { venueId, name, category, description, startAt, doorsOpenAt, durationMinutes } = req.body

    if (!venueId || !name || !category || !description || !startAt || !doorsOpenAt || !durationMinutes) {
      res.status(400).json({ message: 'Please fill all required fields' })
      return
    }

    // The logged in admin creates the event
    const createdById = req.user!.id

    const event = await createEvent(createdById, req.body)
    res.status(201).json({ message: 'Event created successfully', event })
  } catch (error: any) {
    res.status(500).json({ message: error.message })
  }
}

/**
 * Update an event
 * PUT /api/events/:id
 */
export const update = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string
    const event = await updateEvent(id, req.body)
    res.status(200).json({ message: 'Event updated successfully', event })
  } catch (error: any) {
    res.status(400).json({ message: error.message })
  }
}

/**
 * Delete an event
 * DELETE /api/events/:id
 */
export const remove = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string
    const result = await deleteEvent(id)
    res.status(200).json(result)
  } catch (error: any) {
    res.status(400).json({ message: error.message })
  }
}

/**
 * Publish an event
 * PATCH /api/events/:id/publish
 */
export const publish = async (req: Request, res: Response) => {
  try {
    const id = req.params['id'] as string
    const event = await publishEvent(id)
    res.status(200).json({ message: 'Event published successfully', event })
  } catch (error: any) {
    res.status(400).json({ message: error.message })
  }
}

/**
 * Admin console list: every event, any status
 * GET /api/events/admin?status=DRAFT&q=jazz&page=1
 */
export const getAdminEvents = async (req: Request, res: Response) => {
  try {
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined
    const status = EVENT_STATUSES.includes(statusParam as EventStatusFilter) ? (statusParam as EventStatusFilter) : undefined
    const q = typeof req.query.q === 'string' ? req.query.q : undefined
    const result = await listEventsForAdmin({ status, q, page: Number(req.query.page) || 1 })
    res.status(200).json(result)
  } catch (error: any) {
    res.status(500).json({ message: error.message })
  }
}