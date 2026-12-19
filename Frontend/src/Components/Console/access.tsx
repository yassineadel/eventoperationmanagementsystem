// What the signed-in admin may open in the console. Loaded once from /api/admin/me; the server checks
// every request again, so this only decides what to show.
import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { api } from './api'
import { useLoad } from './hooks'
import { ErrorBox, Loading } from './ui'
import { AccessContext, SECTION_LABEL, useAccess, type Access, type Section } from './accessModel'

export function AccessProvider({ children }: { children: ReactNode }) {
  const { data, error, loading, reload } = useLoad(() => api.get<Access>('/me'), [])
  if (loading && !data) return <Loading />
  if (error || !data) return <ErrorBox error={error} retry={reload} />
  return <AccessContext.Provider value={{ ...data, can: (s) => data.superAdmin || data.permissions.includes(s) }}>{children}</AccessContext.Provider>
}

/** A page for one section: shows a clear message instead of the page when the admin lacks it. */
export function RequireSection({ section, children }: { section: Section | 'SUPER'; children: ReactNode }) {
  const { can, superAdmin } = useAccess()
  if (section === 'SUPER' ? superAdmin : can(section)) return <>{children}</>
  return <div className="cx-card cx-denied" style={{ margin: '40px auto' }}>
    <h1>No access</h1>
    <p>{section === 'SUPER' ? 'Only a super admin can manage who has access.' : `You don't have access to ${SECTION_LABEL[section]}. Ask a super admin to give it to you.`}</p>
    <Link className="cx-btn is-primary" to="/admin">Back to the console</Link>
  </div>
}

// Where each section lives, in menu order: an admin without the dashboard lands on their first section
const HOME_ORDER: [Section, string][] = [
  ['DASHBOARD', '/admin'], ['EVENTS', '/admin/events'], ['INVITATIONS', '/admin/invitations'], ['ORDERS_TICKETS', '/admin/orders'],
  ['REFUNDS', '/admin/refunds'], ['CUSTOMERS', '/admin/users'], ['VENUES', '/admin/venues'], ['GATE_STAFF', '/admin/staff'], ['ACTIVITY', '/admin/activity'], ['SITE_PAGES', '/admin/site-pages'],
]

/** The console's front page: the dashboard, the admin's first section, or a "waiting for access" note. */
export function ConsoleHome({ children }: { children: ReactNode }) {
  const { can, superAdmin } = useAccess()
  if (can('DASHBOARD')) return <>{children}</>
  const first = HOME_ORDER.find(([s]) => can(s))
  if (first) return <Navigate to={first[1]} replace />
  if (superAdmin) return <Navigate to="/admin/access" replace />
  return <div className="cx-card cx-denied" style={{ margin: '40px auto' }}>
    <h1>Waiting for access</h1>
    <p>Your admin account is ready, but no sections have been given to you yet. Ask a super admin to choose what you can open.</p>
    <Link className="cx-btn is-primary" to="/">Back to the website</Link>
  </div>
}
