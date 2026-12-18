import { Router } from 'express'
import passport from 'passport'
import { googleState } from './google-state'
import { signWebsiteSession } from '../../utils/sessions'
import { setAuthCookie } from '../../utils/cookie'
import { env } from '../../config/env'
import { validate } from '../../middleware/validate.middleware'
import { authLimiter, emailLimiter } from '../../middleware/rateLimit.middleware'
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
  changePasswordSchema,
  requestEmailChangeSchema,
  verifyEmailChangeSchema,
  updatePreferencesSchema,
  requestDeletionSchema,
} from './auth.schemas'
import {
  register,
  login,
  verify,
  forgotPasswordHandler,
  resetPasswordHandler,
  logout,
  me,
  updateMe,
  changePasswordHandler,
  requestEmailChangeHandler,
  verifyEmailChangeHandler,
  updatePreferencesHandler,
  requestDeletionHandler,
  cancelDeletionHandler,
} from './auth.controller'
import { protect, verifyFactor } from '../../middleware/auth.middleware'

const router = Router()

router.post('/register', emailLimiter, validate(registerSchema), register)
router.post('/verify-email', authLimiter, validate(verifyEmailSchema), verify)
router.post('/login', authLimiter, validate(loginSchema), login)
router.post('/forgot-password', emailLimiter, validate(forgotPasswordSchema), forgotPasswordHandler)
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), resetPasswordHandler)
router.post('/verify-factor', authLimiter, verifyFactor)
router.post('/logout', logout)

const google = googleState(env.NODE_ENV === 'production')
router.get('/google', (req, res, next) => {
  passport.authenticate('google', { scope: ['profile', 'email'], state: google.issue(res) })(req, res, next)
})
router.get('/me', protect, me)
router.patch('/me', protect, validate(updateProfileSchema), updateMe)
router.post('/change-password', protect, authLimiter, validate(changePasswordSchema), changePasswordHandler)
router.post('/change-email/request', protect, emailLimiter, validate(requestEmailChangeSchema), requestEmailChangeHandler)
router.post('/change-email/verify', protect, authLimiter, validate(verifyEmailChangeSchema), verifyEmailChangeHandler)
router.patch('/me/preferences', protect, validate(updatePreferencesSchema), updatePreferencesHandler)
router.post('/me/deletion', protect, authLimiter, validate(requestDeletionSchema), requestDeletionHandler)
router.delete('/me/deletion', protect, cancelDeletionHandler)
router.get(
  '/google/callback',
  google.verify,
  passport.authenticate('google', {
    session: false,
    failureRedirect: `${env.FRONTEND_URL}/login?error=blocked`,
  }),
  (req, res) => {
    const token = signWebsiteSession(req.user!, env.JWT_SECRET)

    setAuthCookie(res, token)
    res.redirect(`${env.FRONTEND_URL}/auth/callback`)
  }
)


export default router
