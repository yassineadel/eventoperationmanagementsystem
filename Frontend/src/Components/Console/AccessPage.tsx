// Super admins only: choose which console sections each website admin can open, what each app admin
// can do in the scanner app, and which app account belongs to which admin. Changes apply on the admin's
// next click; the server checks access on every request.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from './api'
import { ABILITY_LABEL, SECTION_HINT, SECTION_LABEL, type Ability, type Section } from './accessModel'
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader } from './ui'
import { dateTime } from './format'
import { useAction, useLoad } from './hooks'

type WebsiteAdmin = {
  id: string; fullName: string; email: string; isBlocked: boolean; isTest: boolean
  superAdmin: boolean; permissions: Section[]; linkedStaff: { id: string; username: string } | null
}
type AppAdmin = {
  id: string; fullName: string; username: string; isBlocked: boolean; lastLoginAt: string | null
  superAdmin: boolean; permissions: Ability[]; linkedUser: { id: string; fullName: string; email: string } | null
}
type AccessData = { sections: Section[]; abilities: Ability[]; admins: WebsiteAdmin[]; appAdmins: AppAdmin[] }

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

function Toggles<T extends string>({ all, on, label, hint, onChange, disabled }: {
  all: T[]; on: T[]; label: Record<T, string>; hint?: Record<T, string>; onChange: (next: T[]) => void; disabled?: boolean
}) {
  return <div className="cx-access-toggles">{all.map((k) => {
    const active = on.includes(k)
    return <button key={k} type="button" role="switch" aria-checked={active} disabled={disabled} title={hint?.[k]}
      className={`cx-access-toggle${active ? ' is-on' : ''}`}
      onClick={() => onChange(active ? on.filter((x) => x !== k) : [...on, k])}>
      <span className="cx-access-dot" aria-hidden="true" />{label[k]}
    </button>
  })}</div>
}

function AdminRow({ a, sections, onSaved }: { a: WebsiteAdmin; sections: Section[]; onSaved: (d: AccessData) => void }) {
  const [draft, setDraft] = useState<Section[]>(a.permissions)
  const { run, busy } = useAction()
  const changed = !same(draft, a.permissions)
  return <div className="cx-access-row">
    <div className="cx-access-who">
      <span className="cx-avatar">{a.fullName.charAt(0).toUpperCase()}</span>
      <span className="cx-two"><span className="cx-strong">{a.fullName} {a.superAdmin && <Badge value="ADMIN" label="Super admin" />} {a.isTest && <Badge value="VOID" label="Test account" />} {a.isBlocked && <Badge value="BLOCKED" />}</span>
        <span className="cx-muted cx-small">{a.email}{a.linkedStaff ? ` · app account ${a.linkedStaff.username}` : ''}</span></span>
    </div>
    {a.superAdmin
      ? <p className="cx-muted cx-small cx-access-note">Every section, always. Super admins are set in the server settings, so they can't be locked out here.</p>
      : <>
        <Toggles all={sections} on={draft} label={SECTION_LABEL} hint={SECTION_HINT} onChange={setDraft} disabled={busy} />
        <div className="cx-access-actions">
          {!draft.length && <span className="cx-small cx-muted">No sections: they see "Waiting for access".</span>}
          {changed && <button className="cx-btn is-small is-ghost" onClick={() => setDraft(a.permissions)} disabled={busy}>Undo</button>}
          <button className="cx-btn is-small is-primary" disabled={!changed || busy}
            onClick={() => run(async () => onSaved(await api.put<AccessData>(`/admins/${a.id}/sections`, { sections: draft })), `Access saved for ${a.fullName}`)}>Save</button>
        </div>
      </>}
  </div>
}

function AppAdminRow({ s, abilities, admins, onSaved }: { s: AppAdmin; abilities: Ability[]; admins: WebsiteAdmin[]; onSaved: (d: AccessData) => void }) {
  const [draft, setDraft] = useState<Ability[]>(s.permissions)
  const { run, busy } = useAction()
  const changed = !same(draft, s.permissions)
  // An admin can have one app account; offer the ones still free (and this account's own)
  const linkable = admins.filter((a) => !a.linkedStaff || a.linkedStaff.id === s.id)
  return <div className="cx-access-row">
    <div className="cx-access-who">
      <span className="cx-avatar">{s.fullName.charAt(0).toUpperCase()}</span>
      <span className="cx-two"><span className="cx-strong">{s.fullName} {s.superAdmin && <Badge value="ADMIN" label="Super admin" />} {s.isBlocked && <Badge value="BLOCKED" />}</span>
        <span className="cx-muted cx-small cx-mono">{s.username}{s.lastLoginAt ? ` · last sign-in ${dateTime(s.lastLoginAt)}` : ' · never signed in'}</span></span>
    </div>
    <label className="cx-access-link"><span className="cx-small cx-muted">Belongs to</span>
      <select className="cx-input" value={s.linkedUser?.id ?? ''} disabled={busy}
        onChange={(e) => run(async () => onSaved(await api.put<AccessData>(`/staff/${s.id}/link`, { userId: e.target.value || null })),
          e.target.value ? 'App account linked' : 'App account unlinked')}>
        <option value="">Not linked to a website admin</option>
        {linkable.map((a) => <option key={a.id} value={a.id}>{a.fullName} ({a.email}){a.superAdmin ? ' · super admin' : ''}</option>)}
      </select>
    </label>
    {s.superAdmin
      ? <p className="cx-muted cx-small cx-access-note">Linked to a super admin: every ability, at every event in the app.</p>
      : <>
        <Toggles all={abilities} on={draft} label={ABILITY_LABEL} onChange={setDraft} disabled={busy} />
        <div className="cx-access-actions">
          {!draft.length && <span className="cx-small cx-muted">No abilities: the app shows nothing they can do yet.</span>}
          {changed && <button className="cx-btn is-small is-ghost" onClick={() => setDraft(s.permissions)} disabled={busy}>Undo</button>}
          <button className="cx-btn is-small is-primary" disabled={!changed || busy}
            onClick={() => run(async () => onSaved(await api.put<AccessData>(`/staff/${s.id}/abilities`, { abilities: draft })), `Abilities saved for ${s.fullName}`)}>Save</button>
        </div>
      </>}
  </div>
}

export default function AccessPage() {
  const { data, error, loading, reload, setData } = useLoad(() => api.get<AccessData>('/admins'), [])
  if (loading && !data) return <Loading />
  if (error || !data) return <ErrorBox error={error} retry={reload} />

  return <>
    <PageHeader title="Access" sub="Choose what each admin can open on the website and do in the scanner app. Only super admins see this page." />

    <div className="cx-stack">
      <Card title="Website admins">
        <p className="cx-muted cx-small" style={{ marginTop: 0 }}>Each switch opens one console section. New admins start with none. To make someone an admin, open them in Customers.</p>
        {data.admins.length ? <div className="cx-access-list">{data.admins.map((a) =>
          <AdminRow key={`${a.id}:${a.permissions.join()}`} a={a} sections={data.sections} onSaved={setData} />)}</div> : <Empty>No admins.</Empty>}
      </Card>

      <Card title="Scanner app admins">
        <p className="cx-muted cx-small" style={{ marginTop: 0 }}>
          Scanners always scan and use the guest list for the events they're assigned to. App admins only get the abilities ticked here.
          Invitations from the app work only for events the admin is assigned to in <Link to="/admin/staff">Gate staff</Link>, and share each event's limit with the website.
        </p>
        {data.appAdmins.length ? <div className="cx-access-list">{data.appAdmins.map((s) =>
          <AppAdminRow key={`${s.id}:${s.permissions.join()}:${s.linkedUser?.id ?? ''}`} s={s} abilities={data.abilities} admins={data.admins} onSaved={setData} />)}</div>
          : <Empty>No app admins yet. Add one in Gate staff with the App admin role.</Empty>}
        <div className="cx-note is-blue" style={{ marginTop: 14 }}>
          To give a super admin full access in the app, add an app admin account for them in <Link to="/admin/staff">Gate staff</Link>, then choose them under "Belongs to".
        </div>
      </Card>
    </div>
  </>
}
