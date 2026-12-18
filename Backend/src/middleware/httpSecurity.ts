import { alertOps } from '../utils/alerts'
import type {} from './auth.middleware'
import type { ErrorRequestHandler, RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'

// Browser writes must come from our UI. Native clients and signed server webhooks
// have no Origin and do not use the website session cookie.
export function browserWrites(frontendUrl: string): RequestHandler {
  const allowed = new URL(frontendUrl).origin
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
    const origin = req.get('Origin')
    if (origin === allowed) return next()
    if (origin === undefined && req.cookies?.token === undefined &&
        req.get('Sec-Fetch-Site') !== 'cross-site') return next()
    res.locals.rejectReason = 'origin'
    res.status(403).json({ message: 'Request origin not permitted' })
  }
}

// Include a correlation ID but never record URLs, identifiers, cookies or bodies.
export const securityEvents: RequestHandler = (req, res, next) => {
  const requestId = randomUUID()
  res.set('X-Request-ID', requestId)
  res.once('finish', () => {
    const status = res.statusCode
    if (status >= 500 && req.originalUrl?.startsWith('/api/gate/')) alertOps('gate_error')
    if (status >= 500 && req.originalUrl?.startsWith('/api/payments/')) alertOps('payment_error')
    if (req.user?.role === 'ADMIN' && !['GET','HEAD','OPTIONS'].includes(req.method)) {
      console.info(JSON.stringify({ event: 'admin_write', actor: req.user.id, requestId, status,
        method: req.method, route: req.route?.path ?? 'unmatched' }))
    }
    if ([400, 401, 403, 413, 415, 422, 429].includes(status) || status >= 500) {
      console.warn(JSON.stringify({ event: 'api_rejection', requestId, status, reason: res.locals.rejectReason,
        method: req.method, route: req.route?.path ?? 'unmatched' }))
    }
  })
  next()
}

const reservedKeys = new Set(['__proto__', 'prototype', 'constructor'])

// The API accepts data objects, never client-defined query operators or object prototypes.
function validStructure(value: unknown, depth = 0): boolean {
  if (depth > 16) return false
  if (typeof value === 'string') return !value.includes('\0')
  if (typeof value === 'number') return Number.isFinite(value)
  if (!value || typeof value !== 'object') return true
  return Object.entries(value).every(([key, child]) =>
    !reservedKeys.has(key) && !key.startsWith('$') && !key.includes('\0') && validStructure(child, depth + 1))
}

export const apiInput: RequestHandler = (req, res, next) => {
  // The signed webhook is a raw buffer. Poster uploads have their own router.
  if (Buffer.isBuffer(req.body)) return next()
  const hasBody = req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0
  if (hasBody && !req.is('application/json')) {
    res.locals.rejectReason = 'content_type'
    res.status(415).json({ message: 'Expected an application/json request.' })
    return
  }
  if (req.body !== undefined && (!req.body || typeof req.body !== 'object' ||
      Array.isArray(req.body) || !validStructure(req.body))) {
    res.locals.rejectReason = 'body_structure'
    res.status(400).json({ message: 'Invalid request structure.' })
    return
  }
  next()
}

export const apiPrivacy: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
}

// Only send fixed messages. Parser errors can include the original request body.
export const safeError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  const status = error?.status ?? error?.statusCode
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    res.locals.rejectReason = status === 413 ? 'size_limit' : 'invalid_request'
    const message = status === 413 ? 'Request too large'
      : status === 415 ? 'Unsupported media type' : 'Invalid request'
    res.status(status).json({ message })
    return
  }
  res.status(500).json({ message: 'Internal server error' })
}
