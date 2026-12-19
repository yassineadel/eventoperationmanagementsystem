// Super admins decide what every other admin can do: console sections for website admins, abilities in
// the scanner app for app admins, and which app account belongs to which website admin. Every change is
// audit-logged and applies on the admin's next request (access is read from the database each time).
import type { AdminPermission, AppPermission } from '@prisma/client'
import prisma from '../../config/db'
import { ADMIN_SECTIONS, APP_ABILITIES, adminAccess, appAccess, isSuperAdminEmail } from '../../utils/access'
import { AdminError, audit } from './admin.service'

const listOf = <T extends string>(value: unknown, allowed: T[], what: string): T[] => {
  if (!Array.isArray(value) || value.some((v) => !allowed.includes(v as T))) throw new AdminError(`Choose ${what} from the list`)
  return allowed.filter((a) => value.includes(a))
}

/** GET /api/admin/admins: every website admin and every app admin, with what each one can do. */
export const getAccess = async () => {
  const [admins, appAdmins] = await Promise.all([
    prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true, fullName: true, email: true, role: true, adminPermissions: true, isBlocked: true, isSynthetic: true, linkedStaff: { select: { id: true, username: true } } },
      orderBy: { fullName: 'asc' },
    }),
    prisma.staffAccount.findMany({
      where: { role: 'APP_ADMIN' },
      select: {
        id: true, fullName: true, username: true, role: true, isBlocked: true, appPermissions: true, lastLoginAt: true,
        linkedUser: { select: { id: true, fullName: true, email: true, role: true } },
      },
      orderBy: { fullName: 'asc' },
    }),
  ])
  return {
    sections: ADMIN_SECTIONS,
    abilities: APP_ABILITIES,
    admins: admins.map((a) => ({
      id: a.id, fullName: a.fullName, email: a.email, isBlocked: a.isBlocked, isTest: a.isSynthetic,
      linkedStaff: a.linkedStaff, ...adminAccess(a),
    })),
    appAdmins: appAdmins.map((s) => ({
      id: s.id, fullName: s.fullName, username: s.username, isBlocked: s.isBlocked, lastLoginAt: s.lastLoginAt,
      linkedUser: s.linkedUser ? { id: s.linkedUser.id, fullName: s.linkedUser.fullName, email: s.linkedUser.email } : null,
      ...appAccess(s),
    })),
  }
}

/** PUT /api/admin/admins/:id/sections  body: { sections: [...] } */
export const setAdminSections = async (actorId: string, userId: string, body: Record<string, unknown>) => {
  const sections = listOf<AdminPermission>(body.sections, ADMIN_SECTIONS, 'sections')
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, email: true } })
  if (!user || user.role !== 'ADMIN') throw new AdminError('Admin not found', 404)
  if (isSuperAdminEmail(user.email)) throw new AdminError('Super admins always have every section')
  await prisma.user.update({ where: { id: userId }, data: { adminPermissions: sections } })
  await audit(actorId, 'ADMIN_SECTIONS_SET', 'User', userId, { sections })
  return getAccess()
}

/** PUT /api/admin/staff/:id/abilities  body: { abilities: [...] } (app admins only) */
export const setStaffAbilities = async (actorId: string, staffId: string, body: Record<string, unknown>) => {
  const abilities = listOf<AppPermission>(body.abilities, APP_ABILITIES, 'abilities')
  const staff = await prisma.staffAccount.findUnique({ where: { id: staffId }, select: { role: true } })
  if (!staff) throw new AdminError('Staff account not found', 404)
  if (staff.role !== 'APP_ADMIN') throw new AdminError('Scanners always scan and use the guest list for their events; only app admins have abilities')
  await prisma.staffAccount.update({ where: { id: staffId }, data: { appPermissions: abilities } })
  await audit(actorId, 'APP_ABILITIES_SET', 'StaffAccount', staffId, { abilities })
  return getAccess()
}

/**
 * PUT /api/admin/staff/:id/link  body: { userId } or { userId: null }
 * Links an app admin account to a website admin. A super admin's linked account has every app ability.
 */
export const linkStaff = async (actorId: string, staffId: string, body: Record<string, unknown>) => {
  const userId = body.userId === null ? null : String(body.userId ?? '')
  const staff = await prisma.staffAccount.findUnique({ where: { id: staffId }, select: { role: true } })
  if (!staff) throw new AdminError('Staff account not found', 404)
  if (staff.role !== 'APP_ADMIN') throw new AdminError('Only app admin accounts can be linked to a website admin')
  if (userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, linkedStaff: { select: { id: true } } } })
    if (!user || user.role !== 'ADMIN') throw new AdminError('Choose a website admin')
    if (user.linkedStaff && user.linkedStaff.id !== staffId) throw new AdminError('That admin already has a linked app account. Unlink it first.')
  }
  await prisma.staffAccount.update({ where: { id: staffId }, data: { linkedUserId: userId } })
  await audit(actorId, userId ? 'STAFF_LINKED' : 'STAFF_UNLINKED', 'StaffAccount', staffId, userId ? { userId } : undefined)
  return getAccess()
}
