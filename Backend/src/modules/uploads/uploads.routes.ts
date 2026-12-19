import express, { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { protect, restrictTo } from '../../middleware/auth.middleware'
import { requireSection } from '../../utils/access'
import { eventPoster } from './uploads.controller'
import { EVENT_POSTER_MAX_BYTES, posterTypes } from './poster'

const router = Router()
// Posters and venue pictures
router.use(protect, restrictTo('ADMIN'), requireSection('EVENTS', 'VENUES'))

router.post('/event-poster',
  rateLimit({ windowMs: 60_000, limit: 12, keyGenerator: req => req.user!.id,
    standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'Too many uploads. Try again in a minute.' } }),
  (req, res, next) => {
    if (!req.is(posterTypes)) {
      res.locals.rejectReason = 'image_type'
      res.status(415).json({ message: 'Choose a JPG, PNG or WebP photo.' })
      return
    }
    next()
  },
  express.raw({ type: posterTypes, limit: EVENT_POSTER_MAX_BYTES, inflate: false }),
  eventPoster,
)

export default router
