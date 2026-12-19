import { revoked } from '../utils/revocation'
import { Request, Response, NextFunction } from 'express'
import type {} from 'passport'
import jwt from 'jsonwebtoken'
import { createHash } from 'node:crypto'
import { verify } from 'otplib'
import { credentialTag, sessionToken, verifySession } from '../utils/sessions'
import redis from '../config/redis'
import { env } from '../config/env'
import prisma from '../config/db'
import { DELETED_EMAIL_DOMAIN } from '../modules/auth/account-deletion.worker'
import { adminAccess } from '../utils/access'
import type { AdminPermission } from '@prisma/client'

const JWT_SECRET = env.JWT_SECRET

// Extend Express User type to include id and role
export interface AuthUser {
  id: string
  role: string
  // console access for administrators (see utils/access.ts); empty for customers
  superAdmin?: boolean
  permissions?: AdminPermission[]
}

declare global {
  namespace Express {
    interface User {
      id: string
      role: string
      superAdmin?: boolean
      permissions?: AdminPermission[]
    }
  }
}

type Authentication = { user: AuthUser } | { status: 401 | 403; message: string }

/**
 * Checks a token the way every protected route does: signature and expiry first (no network), then
 * Redis "was this token logged out?" and the database "does the account still exist / is it
 * blocked?" at the same time: one round trip instead of two.
 */
const authenticate = async (token: string): Promise<Authentication> => {
  try {
    const id = verifySession(token, JWT_SECRET, 'web')
    const claims = jwt.decode(token) as jwt.JwtPayload
    const [isBlacklisted, account, signedOut] = await Promise.all([
      redis.get(`blacklist:${token}`),
      // The account may have been deleted (anonymised) after this token was made
      prisma.user.findUnique({ where: { id }, select: { email: true, isSynthetic: true, passwordHash: true, role: true, isBlocked: true, adminPermissions: true } }),
      revoked('web', id, claims.iat!),
    ])
    if (isBlacklisted || signedOut) return { status: 401, message: 'Token is no longer valid. Please login again.' }
    if (!account || (env.NODE_ENV === 'production' && account.isSynthetic) || account.email.endsWith(DELETED_EMAIL_DOMAIN)) return { status: 401, message: 'This account no longer exists.' }
    // An administrator can block an account at any time: that applies at once, not at the next login
    if (account.isBlocked) return { status: 403, message: 'This account has been blocked. Please contact support.' }
    if (claims.credential !== credentialTag(id, account.passwordHash, JWT_SECRET)) {
      return { status: 401, message: 'Sign in again after changing credentials.' }
    }
    // The role is read from the database so an admin promotion or demotion applies at once
    // Console access too, so a super admin's change to someone's sections applies at once
    return { user: { id, role: account.role, ...adminAccess(account) } }
  } catch {
    return { status: 401, message: 'Invalid or expired token.' }
  }
}

const tokenOf = (req: Request) => sessionToken(req.cookies?.token, req.headers.authorization)

/**
 * Middleware to protect routes: the user must be logged in
 */
export const protect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const token = tokenOf(req)
  if (!token) {
    res.status(401).json({ message: 'Access denied. No token provided.' })
    return
  }
  const result = await authenticate(token)
  if ('status' in result) {
    res.status(result.status).json({ message: result.message })
    return
  }
  if (requiresFactor(result.user)) {
    const fresh = !['GET', 'HEAD'].includes(req.method)
    if (!await verified(token, result.user, fresh)) {
      res.status(403).json({ code: 'MFA_REQUIRED', message: 'Authenticator verification required.' })
      return
    }
  }
  req.user = result.user
  next()
}

/**
 * For routes open to everyone that do more for signed-in users (e.g. the chatbot answering
 * "where are my tickets?"): sets req.user when a valid token is sent, and otherwise simply
 * continues as a visitor, never rejecting the request.
 */
export const identifyUser = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const token = tokenOf(req)
  if (token) {
    const result = await authenticate(token)
    if ('user' in result && (!requiresFactor(result.user) || await verified(token, result.user, false))) req.user = result.user
  }
  next()
}

/**
 * Middleware to restrict routes to specific roles
 */
export const restrictTo = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: 'You do not have permission to perform this action.' })
      return
    }
    next()
  }
}

export function requiresFactor(user: AuthUser) {
  return Boolean(env.MFA_SECRETS?.[user.id]) || (env.NODE_ENV === 'production' && user.role === 'ADMIN')
}

function grantKey(token: string, user: AuthUser) {
  return 'mfa:' + createHash('sha256').update(JSON.stringify([token, user.role, env.MFA_SECRETS?.[user.id]])).digest('hex')
}

async function verified(token: string, user: AuthUser, fresh: boolean) {
  if (!env.MFA_SECRETS?.[user.id]) return false
  const at = Number(await redis.get(grantKey(token, user)))
  return at > 0 && Date.now() - at < (fresh ? 300 : 28800) * 1000
}

export async function verifyFactor(req: Request, res: Response) {
  const token = tokenOf(req)
  const result = token && await authenticate(token)
  if (!token || !result || !('user' in result)) {
    res.status(401).json({ message: 'Sign in again.' })
    return
  }
  const { user } = result
  const secret = env.MFA_SECRETS?.[user.id]
  const code = req.body?.code
  if (!secret || typeof code !== 'string' || !/^\d{6}$/.test(code) ||
      !(await verify({ secret, token: code })).valid ||
      !await redis.set('mfa-used:' + user.id + ':' + createHash('sha256').update(secret + code).digest('hex'), '1', 'EX', 90, 'NX')) {
    res.status(403).json({ message: 'Verification failed. Use a new code or contact your administrator.' })
    return
  }
  await redis.set(grantKey(token, user), String(Date.now()), 'EX', 28800)
  res.json({ message: 'Verified' })
}
