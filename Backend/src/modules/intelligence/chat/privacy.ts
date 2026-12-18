import { env } from '../../../config/env'

export function privateRecordsAllowed() {
  return env.AI_PRIVATE_RECORDS === 'true'
}

export function chatRole(user?: { role: string }): 'customer' | 'admin' | 'visitor' {
  if (!privateRecordsAllowed()) return 'visitor'
  if (user?.role === 'ADMIN') return 'admin'
  return user?.role === 'USER' ? 'customer' : 'visitor'
}
