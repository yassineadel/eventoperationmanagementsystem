import { revoked } from '../../utils/revocation'
import { demoStaff } from './demo'
import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { verifySession } from '../../utils/sessions'
import type { AppPermission, StaffRole } from '@prisma/client'
import { appAccess } from '../../utils/access'
import prisma from '../../config/db'
import { env } from '../../config/env'

// After protectGate, req.gate says which staff member is calling
declare global {
  namespace Express {
    interface Request {
      // permissions and superAdmin: what this account may do in the app (utils/access.ts)
      gate?: { staffId: string; role: StaffRole; superAdmin: boolean; permissions: AppPermission[] }
    }
  }
}

/**
 * Lets a request through only with a valid staff token from POST /api/gate/login.
 * The app sends it as:  Authorization: Bearer <token>
 */
export const protectGate = async (req: Request, res: Response, next: NextFunction) => {
  // 1. Read the token from the header
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) {
    res.status(401).json({ message: 'Please log in' })
    return
  }

  // Check signature, token type, expiry and staff ID before any database call.
  let staffId: string
  try {
    staffId = verifySession(token, env.JWT_SECRET, 'gate')
  } catch {
    res.status(401).json({ message: 'Your session has expired. Please log in again.' })
    return
  }

  // 4. The staff member must still exist and not be blocked (blocking works at once, FR-APP-07)
  const staff = await prisma.staffAccount.findUnique({
    where: { id: staffId },
    select: {
      id: true, username: true, role: true, isBlocked: true, appPermissions: true,
      linkedUser: { select: { email: true, role: true, isBlocked: true } },
    },
  })
  if (!staff) {
    res.status(401).json({ message: 'Please log in with a staff account' })
    return
  }
  if (staff.isBlocked || (env.NODE_ENV === 'production' && demoStaff.has(staff.username.toLowerCase()))) {
    res.status(403).json({ message: 'This staff account is blocked' })
    return
  }

  const claims = jwt.decode(token) as jwt.JwtPayload
  if (await revoked('gate', staffId, claims.iat!)) {
    res.status(401).json({ message: 'Please sign in again.' })
    return
  }
  const deviceIdentifier = req.get('X-Device-Id')
  const device = deviceIdentifier && await prisma.device.findUnique({
    where: { deviceIdentifier }, select: { id: true, isActive: true, activatedAt: true },
  })
  if (!device || !device.isActive || !device.activatedAt ||
      claims.device !== device.id + ':' + device.activatedAt.getTime()) {
    res.status(403).json({ message: 'Device approval required. Sign in again.' })
    return
  }

  // A blocked website account loses the super admin powers of its linked app account too
  const linkedUser = staff.linkedUser && !staff.linkedUser.isBlocked ? staff.linkedUser : null
  const access = appAccess({ ...staff, linkedUser })
  req.gate = { staffId: staff.id, role: staff.role, superAdmin: access.superAdmin, permissions: access.permissions }
  next()
}

/** After protectGate: lets the request through when the account has at least one of these abilities. */
export const requireAbility = (...abilities: AppPermission[]) => (req: Request, res: Response, next: NextFunction) => {
  if (abilities.some((a) => req.gate?.permissions.includes(a))) return next()
  res.status(403).json({ code: 'NO_ACCESS', message: "Your account can't do this yet. Ask a super admin to give you access." })
}
