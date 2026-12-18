import { env } from '../config/env'
import { rateLimit } from 'express-rate-limit'
import { RedisStore } from 'rate-limit-redis'
import redis from '../config/redis'

function sharedStore(name: string) {
  if (env.NODE_ENV !== 'production') return {}
  return { store: new RedisStore({
    prefix: 'hafletna:limit:' + name + ':',
    sendCommand: (command, ...args) => redis.call(command, ...args) as Promise<string | number | (string | number)[]>,
  }) }
}

/** For endpoints an attacker would brute-force: 10 tries per 15 min per IP */
export const authLimiter = rateLimit({
  ...sharedStore('authLimiter'),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
})

/**
 * For the gate app login: 10 failed tries per 15 min per IP.
 * Successful logins don't count, so scanners sharing one venue IP don't lock each other out.
 */
export const gateLoginLimiter = rateLimit({
  ...sharedStore('gateLoginLimiter'),
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
})

/**
 * For the signed-in gate app (scans, guest-list refreshes, sync): 1000 per minute per staff member,
 * not per IP, because many scanners at one venue can share one IP. Counts by req.gate.staffId, so it must run after protectGate.
 */
export const scanLimiter = rateLimit({
  ...sharedStore('scanLimiter'),
  windowMs: 60 * 1000,
  limit: 1000,
  keyGenerator: (req) => req.gate!.staffId,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many scans. Please wait a moment and try again.' },
})

/** For endpoints that send real emails: 3 per hour per IP */
export const emailLimiter = rateLimit({
  ...sharedStore('emailLimiter'),
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please try again later.' },
})

/**
 * For the chatbot: every question costs Gemini requests, and the free tier allows only a few per
 * minute for the whole project. 10 questions a minute per IP is plenty for a person and stops one
 * visitor from using up everyone's quota.
 */
export const assistantLimiter = rateLimit({
  ...sharedStore('assistantLimiter'),
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'You are asking very quickly. Please wait a minute and try again.' },
})

/** Everything else. Development allows more: one person clicking through the admin console and the
 *  website on localhost shares a single IP and would otherwise hit the limit while testing. */
export const generalLimiter = rateLimit({
  ...sharedStore('generalLimiter'),
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'production' ? 300 : 3000,
  // Load tests from Performance/ come from one IP; never skipped in production
  skip: () => env.NODE_ENV !== 'production' && env.PERF_TEST,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please slow down.' },
})