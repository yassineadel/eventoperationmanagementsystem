import { env } from '../../../config/env'

export function privateRecordsAllowed() {
  return env.AI_PRIVATE_RECORDS === 'true'
}

export function chatRole(user?: { role: string; superAdmin?: boolean }): 'customer' | 'admin' | 'visitor' {
  if (!privateRecordsAllowed()) return 'visitor'
  // The admin tools read orders, customers, refunds, staff and activity across every console section,
  // so only super admins get them; other admins chat like visitors.
  if (user?.role === 'ADMIN') return user.superAdmin ? 'admin' : 'visitor'
  return user?.role === 'USER' ? 'customer' : 'visitor'
}
