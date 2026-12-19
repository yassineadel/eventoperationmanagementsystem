import { Suspense, useState } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { usePreferences } from '../Auth/preferences'
import { useSession } from '../Auth/sessionContext'
import { Loading, ToastProvider } from './ui'
import { AccessProvider } from './access'
import { useAccess, type Section } from './accessModel'
import './Console.css'

type NavItem = { to: string; label: string; icon: string; end?: boolean; section: Section | 'SUPER' }
const NAV: NavItem[] = [
  { to: '/admin', label: 'Dashboard', section: 'DASHBOARD', icon: 'M3 13h8V3H3v10Zm0 8h8v-6H3v6Zm10 0h8V11h-8v10Zm0-18v6h8V3h-8Z', end: true },
  { to: '/admin/events', label: 'Events', section: 'EVENTS', icon: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z' },
  { to: '/admin/invitations', label: 'Invitations', section: 'INVITATIONS', icon: 'M3 8l9 6 9-6M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z' },
  { to: '/admin/orders', label: 'Orders', section: 'ORDERS_TICKETS', icon: 'M2 3h3l3 12h11l3-9H6M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z' },
  { to: '/admin/tickets', label: 'Tickets', section: 'ORDERS_TICKETS', icon: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4V5Zm12 0v3m0 3v2m0 3v3' },
  { to: '/admin/refunds', label: 'Refunds', section: 'REFUNDS', icon: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v10m-3-7h4.5a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3H15' },
  { to: '/admin/users', label: 'Customers', section: 'CUSTOMERS', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z' },
  { to: '/admin/venues', label: 'Venues', section: 'VENUES', icon: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
  { to: '/admin/staff', label: 'Gate staff', section: 'GATE_STAFF', icon: 'M9 12l2 2 4-4M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4Z' },
  { to: '/admin/site-pages', label: 'Policies & contact', section: 'SITE_PAGES', icon: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h4' },
  { to: '/admin/activity', label: 'Activity log', section: 'ACTIVITY', icon: 'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z' },
  { to: '/admin/access', label: 'Access', section: 'SUPER', icon: 'M12 15v2m-6 4h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2Zm10-10V7a4 4 0 0 0-8 0v4h8Z' },
]

// The menu shows only the sections this admin has (the server refuses the others anyway)
function ConsoleNav({ onPick }: { onPick: () => void }) {
  const { can, superAdmin } = useAccess()
  const items = NAV.filter((n) => (n.section === 'SUPER' ? superAdmin : can(n.section)))
  return <nav>{items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} onClick={onPick} className={({ isActive }) => (isActive ? 'is-active' : '')}><Svg d={n.icon} />{n.label}</NavLink>)}</nav>
}

function RoleBadge() {
  const { superAdmin } = useAccess()
  return superAdmin ? <span className="cx-badge is-purple" style={{ marginLeft: 8 }}>Super admin</span> : null
}

export const Svg = ({ d, size = 18 }: { d: string; size?: number }) =>
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

/** The admin console shell. Only administrators get in; the server checks the role on every request too. */
export default function ConsoleLayout() {
  const session = useSession()
  const { theme } = usePreferences()
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)

  if (session.status === 'loading') return <div className="cx-root cx-center" data-theme={theme}><Loading /></div>
  if (session.status !== 'authenticated' || !session.user) return <Navigate to="/login" replace />
  if (session.user.role?.toUpperCase() !== 'ADMIN') {
    return <div className="cx-root cx-center" data-theme={theme}><div className="cx-card cx-denied">
      <h1>Administrators only</h1><p>You are signed in as {session.user.email}, which is not an administrator account.</p>
      <Link className="cx-btn is-primary" to="/">Back to the website</Link>
    </div></div>
  }
  const user = session.user

  return <ToastProvider><div className="cx-root" data-theme={theme}><AccessProvider>
    <aside className={`cx-side${menu ? ' is-open' : ''}`}>
      <Link to="/admin" className="cx-brand" onClick={() => setMenu(false)}><img className="cx-brand-mark" src="/favicon.svg" alt="" /><span>Hafletna<small>Admin console</small></span></Link>
      <ConsoleNav onPick={() => setMenu(false)} />
      <div className="cx-side-foot">
        <Link to="/" className="cx-side-link"><Svg d="M10 19l-7-7 7-7M3 12h18" />Back to website</Link>
      </div>
    </aside>
    {menu && <div className="cx-scrim" onClick={() => setMenu(false)} />}
    <div className="cx-main">
      <header className="cx-top">
        <button className="cx-icon-btn cx-menu-btn" onClick={() => setMenu(!menu)} aria-label="Menu"><Svg d="M4 6h16M4 12h16M4 18h16" /></button>
        <span className="cx-crumb">{NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)))?.label ?? 'Admin'}</span>
        <div className="cx-top-right">
          <div className="cx-me"><span className="cx-avatar">{user.fullName.charAt(0).toUpperCase()}</span><span><b>{user.fullName}<RoleBadge /></b><small>{user.email}</small></span></div>
          <button className="cx-btn is-ghost" onClick={() => session.signOut()}>Sign out</button>
        </div>
      </header>
      <main className="cx-content"><Suspense fallback={<Loading />}><Outlet /></Suspense></main>
    </div>
  </AccessProvider></div></ToastProvider>
}
