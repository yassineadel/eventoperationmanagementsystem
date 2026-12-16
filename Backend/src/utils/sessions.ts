import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

// Keep existing lifetimes. The database, not the role claim, authorizes requests.
const website = z.object({
  id: z.uuid(), typ: z.literal('web').optional(), staffId: z.never().optional(),
  exp: z.number().int(), iat: z.number().int(),
})
const gate = z.object({
  staffId: z.uuid(), typ: z.literal('gate'), id: z.never().optional(),
  exp: z.number().int(), iat: z.number().int(),
})

export function signWebsiteSession(user: { id: string; role: string }, secret: string) {
  return jwt.sign({ id: user.id, role: user.role, typ: 'web' }, secret, {
    algorithm: 'HS256', expiresIn: '7d', jwtid: randomUUID(),
  })
}

export function signGateSession(staffId: string, secret: string) {
  return jwt.sign({ staffId, typ: 'gate' }, secret, {
    algorithm: 'HS256', expiresIn: '14h', jwtid: randomUUID(),
  })
}

export function verifySession(token: string, secret: string, kind: 'web' | 'gate'): string {
  const claims = jwt.verify(token, secret, {
    algorithms: ['HS256'], maxAge: kind === 'web' ? '7d' : '14h',
  })
  // Website sessions issued before the type was added remain valid until expiry.
  return kind === 'web' ? website.parse(claims).id : gate.parse(claims).staffId
}

export function sessionToken(cookie: unknown, authorization?: string) {
  if (typeof cookie === 'string' && cookie) return cookie
  return /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1]
}
