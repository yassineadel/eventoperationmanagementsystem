import { alertOps } from './utils/alerts'
import prisma from './config/db'
import redis from './config/redis'
import express from 'express'
import helmet from 'helmet'
import { apiInput, apiPrivacy, browserWrites, safeError, securityEvents } from './middleware/httpSecurity'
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
app.set('json escape', true)

// Behind a proxy (Render, and Vercel passing /api through) so rate limiting sees the real client IP
app.set('trust proxy', env.TRUST_PROXY_HOPS)

// Security headers
app.use(helmet())
app.use('/api', (req, res, next) => {
  if (env.NODE_ENV === 'production' && !req.secure) {
    res.status(403).json({ message: 'HTTPS required' })
    return
  }
  next()
})
app.use('/api', apiPrivacy, securityEvents)

// Allow only our own frontend to call this API from a browser
app.use(
  cors({
    origin: new URL(env.FRONTEND_URL).origin,
    credentials: true,
  })
)

// General limit for everything except the signed-in gate app: scanners at one venue often share one IP,
// and each phone also refreshes its offline guest list every minute, so those requests have their own
// per-staff limit instead (scanLimiter in gate.routes.ts). The gate login stays under the general limit.
const ownGateLimit = (path: string) => path.startsWith('/api/gate/') && path !== '/api/gate/login'
app.use((req, res, next) => (ownGateLimit(req.path) ? next() : generalLimiter(req, res, next)))
app.use(cookieParser())
app.use('/api', browserWrites(env.FRONTEND_URL))

app.use(passport.initialize())
app.use('/api/uploads', uploadRoutes)

// Keep the signed Stripe webhook bytes intact. Apply the smaller limit elsewhere.
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }))
// A phone back online uploads its queued offline scans in one batch (up to 200, about 60 KiB).
app.use('/api/gate/scans/sync', express.json({ limit: '128kb' }))
app.use('/api/admin/site-pages', express.json({ limit: '150kb' }))
app.use(express.json({ limit: '10kb' }))
app.use('/api', apiInput)

app.get('/ready', async (_req, res) => {
  res.set('Cache-Control', 'no-store')
  const timer = AbortSignal.timeout(3000)
  try {
    await Promise.race([
      Promise.all([prisma.$queryRaw`SELECT 1`, redis.ping()]),
      new Promise((_, reject) => timer.addEventListener('abort', () => reject(new Error('timeout')), { once: true })),
    ])
    res.json({ status: 'ready' })
  } catch {
    alertOps('dependency_unavailable')
    res.status(503).json({ status: 'unavailable' })
  }
})

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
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
app.get('/api/site-pages', async (_req, res, next) => {
  try {
    res.json(await prisma.sitePage.findMany())
  } catch (error) {
    next(error)
  }
})
app.use('/api/admin', adminRoutes)
if (env.NODE_ENV !== 'production' || env.ENABLE_AI === 'true') app.use('/api/assistant', assistantRoutes)

// Unknown route
app.use((_req, res) => {
  res.status(404).json({ message: 'Route not found' })
})

app.use(safeError)

export default app
