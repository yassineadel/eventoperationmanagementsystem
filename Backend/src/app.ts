import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import passport from 'passport'
import { env } from './config/env'
import { generalLimiter } from './middleware/rateLimit.middleware'
import authRoutes from './modules/auth/auth.routes'
import eventRoutes from './modules/events/events.routes'
import ticketCategoryRoutes from './modules/tickets-categories/ticket-categories.routes'
import venueRoutes from './modules/venues/venues.routes'
import inventoryRoutes from './modules/inventory/inventory.routes'
import orderRoutes from './modules/orders/orders.routes'
import paymentRoutes from './modules/payments/payments.routes'
import { ticketRoutes, refundRoutes } from './modules/tickets/tickets.routes'
import adminRoutes from './modules/admin/admin.routes'
import './config/google'
import gateRoutes from './modules/gate/gate.routes'
import assistantRoutes from './modules/intelligence/chat/chat.routes'
import uploadRoutes from './modules/uploads/uploads.routes'
import { clearPublicCache } from './utils/publicCache'

const app = express()

// Behind a proxy (Railway, Render, nginx) so rate limiting sees the real client IP
app.set('trust proxy', 1)

// Security headers
app.use(helmet())

// Allow only our own frontend to call this API from a browser
app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
  })
)

// Stripe webhooks are verified against the exact bytes sent, so keep that body raw
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }))

// Parse JSON, with a size cap so nobody can send a 500MB body
app.use(express.json({ limit: '10kb' }))
app.use(cookieParser())

// General limit for everything except gate scans: scanners at one venue often share one IP,
// so scans have their own per-staff limit instead (scanLimiter in gate.routes.ts)
app.use((req, res, next) => (req.path === '/api/gate/scan' ? next() : generalLimiter(req, res, next)))
app.use(passport.initialize())

app.get('/health', (req, res) => {
  res.json({ status: 'ok', environment: env.NODE_ENV })
})

// Public pages are cached in memory (utils/publicCache.ts). Any successful write that can change
// an event, ticket type or venue clears that cache, so admin edits show on the site at once.
// One rule here covers every current and future write route under these paths.
app.use(['/api/admin', '/api/events', '/api/venues', '/api/ticket-categories'], (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    res.on('finish', () => {
      if (res.statusCode < 400) clearPublicCache()
    })
  }
  next()
})

app.use('/api/auth', authRoutes)
app.use('/api/events', eventRoutes)
app.use('/api/ticket-categories', ticketCategoryRoutes)
app.use('/api/venues', venueRoutes)
app.use('/api/inventory', inventoryRoutes)
app.use('/api/orders', orderRoutes)
app.use('/api/payments', paymentRoutes)
app.use('/api/tickets', ticketRoutes)
app.use('/api/refunds', refundRoutes)
app.use('/api/gate', gateRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/assistant', assistantRoutes)
app.use('/api/uploads', uploadRoutes)

// Unknown route
app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' })
})

export default app