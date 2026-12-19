import { Router } from 'express'
import { getEvents, getEvent, getAdminEvents, create, update, remove, publish } from './events.controller'
import { protect, restrictTo } from '../../middleware/auth.middleware'
import { requireSection } from '../../utils/access'

const router = Router()

// GET /api/events/admin - admin only, every status. Must stay ABOVE /:id,
// otherwise Express would treat the word "admin" as an event id.
router.get('/admin', protect, restrictTo('ADMIN'), requireSection('EVENTS'), getAdminEvents)

// GET /api/events - public: visitors browse without an account (BRD §3.3, FR-LST-01)
router.get('/', getEvents)

// GET /api/events/:id - public
router.get('/:id', getEvent)

// POST /api/events - admin only can create events
router.post('/', protect, restrictTo('ADMIN'), requireSection('EVENTS'), create)

// PUT /api/events/:id - admin only can update events
router.put('/:id', protect, restrictTo('ADMIN'), requireSection('EVENTS'), update)

// DELETE /api/events/:id - admin only can delete events
router.delete('/:id', protect, restrictTo('ADMIN'), requireSection('EVENTS'), remove)

// PATCH /api/events/:id/publish - admin only can publish events
router.patch('/:id/publish', protect, restrictTo('ADMIN'), requireSection('EVENTS'), publish)

export default router