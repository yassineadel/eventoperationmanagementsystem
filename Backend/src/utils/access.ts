// Who may do what, for website admins (console sections) and scanner app staff (app abilities).
// Two super admins, named by email in the server settings (SUPER_ADMIN_EMAILS), can do everything on
// both; nobody can take that away from the console. Every other admin gets only what a super admin ticks.
import type { AdminPermission, AppPermission, StaffRole } from '@prisma/client'
import type { NextFunction, Request, Response } from 'express'
import type {} from 'passport' // req.user
import { env } from '../config/env'

export const ADMIN_SECTIONS: AdminPermission[] = [
  'DASHBOARD', 'EVENTS', 'INVITATIONS', 'ORDERS_TICKETS', 'REFUNDS', 'CUSTOMERS', 'VENUES', 'GATE_STAFF', 'ACTIVITY', 'SITE_PAGES',
]
export const APP_ABILITIES: AppPermission[] = ['SCAN', 'GUEST_LIST', 'SEND_INVITATIONS', 'RESEND_INVITATIONS']

// What a scanner (not an app admin) can always do, for the events they are assigned to
const SCANNER_ABILITIES: AppPermission[] = ['SCAN', 'GUEST_LIST']

export const isSuperAdminEmail = (email?: string | null) => Boolean(email && env.SUPER_ADMIN_EMAILS.has(email.trim().toLowerCase()))

/** A website account's console access, read fresh from the database on every request. */
export const adminAccess = (account: { email: string; role: string; adminPermissions: AdminPermission[] | null }) => {
  if (account.role !== 'ADMIN') return { superAdmin: false, permissions: [] as AdminPermission[] }
  if (isSuperAdminEmail(account.email)) return { superAdmin: true, permissions: [...ADMIN_SECTIONS] }
  return { superAdmin: false, permissions: ADMIN_SECTIONS.filter((s) => account.adminPermissions?.includes(s)) }
}

/**
 * A scanner app account's abilities. `anyEvent` means it is not limited to its assigned events:
 * super admins for everything, app admins for scanning and the guest list (as before permissions).
 */
export const appAccess = (staff: {
  role: StaffRole
  appPermissions: AppPermission[] | null
  linkedUser?: { email: string; role: string } | null
}) => {
  const linked = staff.linkedUser
  if (linked && linked.role === 'ADMIN' && isSuperAdminEmail(linked.email)) {
    return { superAdmin: true, permissions: [...APP_ABILITIES], anyEvent: true }
  }
  if (staff.role === 'SCANNER') return { superAdmin: false, permissions: [...SCANNER_ABILITIES], anyEvent: false }
  return { superAdmin: false, permissions: APP_ABILITIES.filter((a) => staff.appPermissions?.includes(a)), anyEvent: true }
}

// req.user as protect sets it (auth.middleware.ts); read through this so the file compiles on its own
const userOf = (req: Request) => req.user as { role?: string; superAdmin?: boolean; permissions?: AdminPermission[] } | undefined

const forbidden = (res: Response, message: string) => res.status(403).json({ code: 'NO_ACCESS', message })

/** After protect: lets the request through when the admin has at least one of these sections. */
export const requireSection = (...sections: AdminPermission[]) => (req: Request, res: Response, next: NextFunction) => {
  const user = userOf(req)
  if (user?.role === 'ADMIN' && sections.some((s) => user.permissions?.includes(s))) return next()
  forbidden(res, "You don't have access to this part of the console. Ask a super admin.")
}

/** After protect: super admins only (managing other admins' access). */
export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
  const user = userOf(req)
  if (user?.role === 'ADMIN' && user.superAdmin) return next()
  forbidden(res, 'Only a super admin can do this.')
}

// Which console section each /api/admin path belongs to. First match wins; a path that matches nothing
// is refused, so a new admin route stays closed until it is given a section here.
type Rule = [RegExp, AdminPermission[] | 'SUPER' | 'ANY']
const ADMIN_ROUTE_RULES: Rule[] = [
  [/^\/admins(\/|$)/, 'SUPER'],
  [/^\/users\/[^/]+\/role$/, 'SUPER'],
  [/^\/staff\/[^/]+\/(abilities|link)$/, 'SUPER'],
  [/^\/lookups$/, 'ANY'],
  [/^\/me$/, 'ANY'],
  [/^\/dashboard$/, ['DASHBOARD']],
  [/^\/activity$/, ['ACTIVITY']],
  [/^\/events\/[^/]+\/invitations(\/|$)/, ['INVITATIONS']],
  [/^\/invitations(\/|$)/, ['INVITATIONS']],
  [/^\/(events|categories)(\/|$)/, ['EVENTS']],
  [/^\/(orders|tickets)(\/|$)/, ['ORDERS_TICKETS']],
  [/^\/refunds(\/|$)/, ['REFUNDS']],
  [/^\/users(\/|$)/, ['CUSTOMERS']],
  [/^\/venues(\/|$)/, ['VENUES']],
  [/^\/(staff|devices)(\/|$)/, ['GATE_STAFF']],
  [/^\/site-pages(\/|$)/, ['SITE_PAGES']],
]

/** The section rule for an /api/admin path (exported for tests). */
export const adminRuleFor = (path: string) => ADMIN_ROUTE_RULES.find(([pattern]) => pattern.test(path))?.[1] ?? null

/** Mounted on the /api/admin router after protect and restrictTo('ADMIN'). */
export const adminRouteGuard = (req: Request, res: Response, next: NextFunction) => {
  const rule = adminRuleFor(req.path)
  if (rule === 'ANY') return next()
  if (rule === 'SUPER') return requireSuperAdmin(req, res, next)
  if (rule) return requireSection(...rule)(req, res, next)
  forbidden(res, "You don't have access to this part of the console. Ask a super admin.")
}
