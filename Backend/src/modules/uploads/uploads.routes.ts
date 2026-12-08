import { Router } from 'express'
import { protect, restrictTo } from '../../middleware/auth.middleware'
import { eventPosterSignature } from './uploads.controller'

// Mounted at /api/uploads. Only administrators may upload photos.
const router = Router()
router.use(protect, restrictTo('ADMIN'))

router.post('/event-poster-signature', eventPosterSignature)

export default router
