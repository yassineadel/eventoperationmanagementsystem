// Console access: the sections and app abilities, their labels, and the hook pages use to check them.
import { createContext, useContext } from 'react'

export type Section = 'DASHBOARD' | 'EVENTS' | 'INVITATIONS' | 'ORDERS_TICKETS' | 'REFUNDS' | 'CUSTOMERS' | 'VENUES' | 'GATE_STAFF' | 'ACTIVITY' | 'SITE_PAGES'
export type Ability = 'SCAN' | 'GUEST_LIST' | 'SEND_INVITATIONS' | 'RESEND_INVITATIONS'

export const SECTION_LABEL: Record<Section, string> = {
  DASHBOARD: 'Dashboard', EVENTS: 'Events', INVITATIONS: 'Invitations', ORDERS_TICKETS: 'Orders & tickets', REFUNDS: 'Refunds',
  CUSTOMERS: 'Customers', VENUES: 'Venues', GATE_STAFF: 'Gate staff & devices', ACTIVITY: 'Activity log', SITE_PAGES: 'Policies & contact',
}
export const SECTION_HINT: Record<Section, string> = {
  DASHBOARD: 'Sales and revenue overview',
  EVENTS: 'Create, edit, publish and cancel events',
  INVITATIONS: 'Send and manage guest invitations',
  ORDERS_TICKETS: 'Orders, tickets, void and resend',
  REFUNDS: 'Approve, reject and settle refunds',
  CUSTOMERS: 'Customer accounts, block and unblock',
  VENUES: 'Venues and seat maps',
  GATE_STAFF: 'Scanner accounts, assignments and phones',
  ACTIVITY: 'Who did what, and when',
  SITE_PAGES: 'Terms, privacy, refund policy and contact details',
}
export const ABILITY_LABEL: Record<Ability, string> = {
  SCAN: 'Scan tickets', GUEST_LIST: 'Guest list & Mark present', SEND_INVITATIONS: 'Send invitations', RESEND_INVITATIONS: 'Resend invitations',
}

export type Access = { superAdmin: boolean; permissions: Section[] }
export const AccessContext = createContext<(Access & { can: (s: Section) => boolean }) | null>(null)

export function useAccess() {
  const access = useContext(AccessContext)
  if (!access) throw new Error('useAccess needs AccessProvider')
  return access
}

