// Guest invitations for one event: set how many may be sent, invite Family or Friends guests by name
// and email, and follow each one (emailed, checked in, cancelled). Every invitation has its own QR code,
// emailed to the guest and checked by the scanner app like a ticket.
import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { api, type Invitation, type InvitationGroup, type InvitationList } from './api'
import { Badge, Card, Confirm, Empty, ErrorBox, Loading, Modal, PageHeader, Progress, SearchBox, Stat, Tabs } from './ui'
import { dateTime, num } from './format'
import { useAction, useLoad } from './hooks'
import { useAccess } from './accessModel'

const MAX_BATCH = 50
const GROUP_LABEL: Record<InvitationGroup, string> = { FAMILY: 'Family', FRIENDS: 'Friends' }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Guest = { key: number; name: string; email: string; group: InvitationGroup }
type View = 'ALL' | InvitationGroup | 'USED' | 'CANCELLED'

let nextKey = 1
const blankGuest = (group: InvitationGroup = 'FAMILY'): Guest => ({ key: nextKey++, name: '', email: '', group })

// "Name, email" per line (a tab or semicolon works too, so a column pair pasted from Excel is fine)
const parsePasted = (text: string, group: InvitationGroup): Guest[] =>
  text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split(/[,\t;]/).map((p) => p.trim()).filter(Boolean)
    const email = parts.find((p) => EMAIL.test(p)) ?? ''
    const name = parts.filter((p) => p !== email).join(' ')
    return { ...blankGuest(group), name, email }
  })

const guestProblem = (g: Guest) =>
  g.name.trim().length < 2 ? 'Enter the full name' : !EMAIL.test(g.email.trim()) ? 'Enter a valid email' : null

export default function InvitationsPage() {
  const { eventId } = useParams()
  const { data, error, loading, reload, setData } = useLoad(() => api.get<InvitationList>(`/events/${eventId}/invitations`), [eventId])
  const { run, busy } = useAction()
  const { can } = useAccess()
  const [quota, setQuota] = useState<string | null>(null)
  const [guests, setGuests] = useState<Guest[]>([blankGuest()])
  const [paste, setPaste] = useState<{ text: string; group: InvitationGroup } | null>(null)
  const [view, setView] = useState<View>('ALL')
  const [search, setSearch] = useState('')
  const [cancelling, setCancelling] = useState<Invitation | null>(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data?.invitations ?? []).filter((i) =>
      (view === 'ALL' || (view === 'USED' || view === 'CANCELLED' ? i.status === view : i.group === view && i.status !== 'CANCELLED')) &&
      (!q || i.guestName.toLowerCase().includes(q) || i.guestEmail.includes(q)))
  }, [data, view, search])

  if (loading && !data) return <Loading />
  if (error || !data) return <ErrorBox error={error} retry={reload} />

  const ended = data.event.status === 'CANCELLED'
  const filled = guests.filter((g) => g.name.trim() || g.email.trim())
  const problems = filled.map(guestProblem)
  const ready = filled.length > 0 && problems.every((p) => !p)
  const tooMany = filled.length > data.remaining
  const quotaValue = quota ?? String(data.quota)
  const quotaChanged = quota !== null && quota !== String(data.quota)

  const update = (key: number, patch: Partial<Guest>) => setGuests((gs) => gs.map((g) => (g.key === key ? { ...g, ...patch } : g)))
  const remove = (key: number) => setGuests((gs) => (gs.length > 1 ? gs.filter((g) => g.key !== key) : [blankGuest(gs[0].group)]))

  const saveQuota = () => run(async () => {
    setData(await api.put<InvitationList>(`/events/${eventId}/invitations/quota`, { quota: Number(quotaValue) }))
    setQuota(null)
  }, 'Invitation limit saved')

  const send = async () => {
    const ok = await run(async () => {
      setData(await api.post<InvitationList>(`/events/${eventId}/invitations`, {
        guests: filled.map((g) => ({ name: g.name.trim(), email: g.email.trim(), group: g.group })),
      }))
    }, filled.length === 1 ? 'Invitation sent' : `${num(filled.length)} invitations sent`)
    // Emails that bounced at once show as "Not delivered" in the list, with Resend
    if (ok) { setGuests([blankGuest(filled.at(-1)?.group)]); setView('ALL') }
  }

  const addPasted = () => {
    if (!paste) return
    const pasted = parsePasted(paste.text, paste.group)
    setGuests((gs) => [...gs.filter((g) => g.name.trim() || g.email.trim()), ...pasted].slice(0, MAX_BATCH))
    setPaste(null)
  }

  return <>
    <PageHeader back={can('EVENTS') ? { to: `/admin/events/${eventId}`, label: data.event.name } : { to: '/admin/invitations', label: 'Invitations' }}
      title="Guest invitations"
      sub={`${data.event.name} · ${dateTime(data.event.startAt)}. Each guest gets a personal QR code by email that admits one person.`} />

    {ended && <div className="cx-note is-red" style={{ marginBottom: 16 }}>This event is cancelled, so no more invitations can be sent.</div>}

    <div className="cx-stats">
      <Stat tone="purple" label="Invitation limit" value={num(data.quota)} hint={data.quota ? undefined : 'Set a limit to start inviting'} />
      <Stat tone="blue" label="Sent" value={num(data.sent)} hint={`${num(data.byGroup.FAMILY ?? 0)} family · ${num(data.byGroup.FRIENDS ?? 0)} friends`} />
      <Stat tone="amber" label="Left to send" value={num(data.remaining)} />
      <Stat tone="green" label="Checked in" value={num(data.checkedIn)} hint={data.sent ? `${Math.round((data.checkedIn / data.sent) * 100)}% of guests` : undefined} />
    </div>

    <div className="cx-grid cx-grid-main">
      <div className="cx-stack">
        <Card title="Invite guests" actions={!ended && data.quota > 0 &&
          <button className="cx-btn is-small is-ghost" onClick={() => setPaste({ text: '', group: guests[0].group })}>Paste a list</button>}>
          {data.quota === 0 ? <Empty>Set how many invitations this event may have, then add your guests here.</Empty> : <>
            <div className="cx-inv-rows">
              {guests.map((g, i) => {
                const problem = (g.name.trim() || g.email.trim()) && guestProblem(g)
                return <div key={g.key} className="cx-inv-row">
                  <span className="cx-inv-num">{i + 1}</span>
                  <input className="cx-input" placeholder="Full name" value={g.name} aria-label={`Guest ${i + 1} name`} disabled={ended}
                    onChange={(e) => update(g.key, { name: e.target.value })} />
                  <input className="cx-input" type="email" placeholder="Email address" value={g.email} aria-label={`Guest ${i + 1} email`} disabled={ended}
                    onChange={(e) => update(g.key, { email: e.target.value })} />
                  <div className="cx-seg" role="radiogroup" aria-label={`Guest ${i + 1} group`}>
                    {(['FAMILY', 'FRIENDS'] as const).map((grp) => <button key={grp} type="button" role="radio" aria-checked={g.group === grp}
                      className={g.group === grp ? 'is-on' : ''} disabled={ended} onClick={() => update(g.key, { group: grp })}>{GROUP_LABEL[grp]}</button>)}
                  </div>
                  <button className="cx-icon-btn" aria-label={`Remove guest ${i + 1}`} onClick={() => remove(g.key)} disabled={ended}>✕</button>
                  {problem && <small className="cx-inv-problem">{problem}</small>}
                </div>
              })}
            </div>
            <div className="cx-inv-foot">
              <button className="cx-btn is-small is-ghost" disabled={ended || guests.length >= MAX_BATCH}
                onClick={() => setGuests((gs) => [...gs, blankGuest(gs.at(-1)?.group)])}>+ Add another guest</button>
              <span className={`cx-small ${tooMany ? 'cx-red' : 'cx-muted'}`}>
                {tooMany ? `Only ${num(data.remaining)} left. Remove ${num(filled.length - data.remaining)} or raise the limit.` : `${num(data.remaining)} of ${num(data.quota)} left`}
              </span>
              <button className="cx-btn is-primary" disabled={ended || busy || !ready || tooMany} onClick={send}>
                {busy ? 'Sending…' : filled.length > 1 ? `Send ${num(filled.length)} invitations` : 'Send invitation'}
              </button>
            </div>
          </>}
        </Card>

        <Card title="Guest list">
          <div className="cx-toolbar">
            <Tabs value={view} onChange={setView} options={[
              { value: 'ALL', label: 'All', count: data.invitations.length },
              { value: 'FAMILY', label: 'Family', count: data.byGroup.FAMILY ?? 0 },
              { value: 'FRIENDS', label: 'Friends', count: data.byGroup.FRIENDS ?? 0 },
              { value: 'USED', label: 'Checked in', count: data.checkedIn },
              { value: 'CANCELLED', label: 'Cancelled', count: data.invitations.length - data.sent },
            ]} />
            <SearchBox value={search} onChange={setSearch} placeholder="Search name or email" />
          </div>
          {rows.length ? <div className="cx-table-wrap"><table className="cx-table">
            <thead><tr><th>Guest</th><th>Group</th><th>Status</th><th>Email</th><th>Sent by</th><th /></tr></thead>
            <tbody>{rows.map((i) => <tr key={i.id}>
              <td><span className="cx-two"><span className="cx-strong">{i.guestName}</span><span className="cx-muted cx-small">{i.guestEmail}</span></span></td>
              <td><Badge value={i.group} label={GROUP_LABEL[i.group]} /></td>
              <td><span className="cx-two"><Badge value={i.status} label={i.status === 'USED' ? 'Checked in' : i.status === 'VALID' ? 'Invited' : undefined} />
                {i.usedAt && <span className="cx-muted cx-small">{dateTime(i.usedAt)}</span>}</span></td>
              <td>{i.emailError && !i.emailedAt
                ? <span className="cx-two"><Badge value="FAILED" label="Not delivered" /><span className="cx-muted cx-small" title={i.emailError}>Check the address, then resend</span></span>
                : i.emailedAt ? <span className="cx-muted cx-small">Sent {dateTime(i.emailedAt)}</span> : <span className="cx-muted cx-small">Sending…</span>}</td>
              <td><span className="cx-two"><span>{i.sentByStaff?.fullName ?? i.sentBy?.fullName ?? '-'}</span><span className="cx-muted cx-small">{i.sentByStaff ? 'Scanner app' : 'Website'}</span></span></td>
              <td className="num">{i.status === 'VALID' && !ended && <>
                <button className="cx-btn is-small is-ghost" disabled={busy}
                  onClick={() => run(async () => setData(await api.post<InvitationList>(`/invitations/${i.id}/resend`)), `Invitation emailed again to ${i.guestEmail}`)}>Resend</button>
                <button className="cx-btn is-small is-ghost" onClick={() => setCancelling(i)}>Cancel</button>
              </>}</td>
            </tr>)}</tbody>
          </table></div> : <Empty>{data.invitations.length ? 'No guests match.' : 'No invitations sent yet.'}</Empty>}
        </Card>
      </div>

      <div className="cx-stack">
        <Card title="Invitation limit">
          <p className="cx-muted cx-small" style={{ marginTop: 0 }}>The most invitations this event may have. Cancelled invitations don't count, so cancelling one frees its place.</p>
          {data.area && <div className="cx-note is-blue cx-small" style={{ margin: '0 0 12px' }}>Invited guests stand in the venue's <b>{data.area.label}</b> area, which holds {num(data.area.capacity)}. The limit can be at most {num(data.area.capacity)}.</div>}
          <div className="cx-inv-quota">
            <input className="cx-input" type="number" min={data.sent} max={data.area?.capacity ?? 10000} step={1} value={quotaValue} disabled={ended}
              aria-label="Invitation limit" onChange={(e) => setQuota(e.target.value)} />
            <button className="cx-btn is-primary" disabled={ended || busy || !quotaChanged || quotaValue === '' || Number(quotaValue) < data.sent || (!!data.area && Number(quotaValue) > data.area.capacity)} onClick={saveQuota}>Save</button>
          </div>
          {quotaChanged && Number(quotaValue) < data.sent && <small className="cx-red cx-small">{num(data.sent)} have been sent already, so the limit can't be lower.</small>}
          {quotaChanged && data.area && Number(quotaValue) > data.area.capacity && <small className="cx-red cx-small">The {data.area.label} area holds {num(data.area.capacity)}, so the limit can't be higher.</small>}
          <div style={{ marginTop: 14 }}><Progress value={data.sent} max={Math.max(data.quota, 1)} /></div>
        </Card>
        <Card title="How it works">
          <ol className="cx-inv-steps">
            <li>Each guest gets an email with their name, the event details and a personal QR code.</li>
            <li>Gate staff scan it in the Hafletna scanner app, online or offline, like a ticket. It works once.</li>
            <li>Cancel an invitation and its code stops working at every gate as soon as the phones sync.</li>
          </ol>
          <div className="cx-note is-blue">Invitations don't use places from the ticket types. Make sure the venue has room for your guests.</div>
        </Card>
      </div>
    </div>

    {paste && <Modal title="Paste a guest list" onClose={() => setPaste(null)} footer={<>
      <button className="cx-btn is-ghost" onClick={() => setPaste(null)}>Back</button>
      <button className="cx-btn is-primary" disabled={!paste.text.trim()} onClick={addPasted}>Add guests</button>
    </>}>
      <p className="cx-muted" style={{ marginTop: 0 }}>One guest per line: name, then email. You can paste two columns straight from Excel. Up to {MAX_BATCH} at a time.</p>
      <textarea className="cx-input" rows={8} autoFocus value={paste.text} placeholder={'Mona Adel, mona@example.com\nKarim Hassan, karim@example.com'}
        onChange={(e) => setPaste({ ...paste, text: e.target.value })} />
      <div className="cx-seg" role="radiogroup" aria-label="Group for these guests" style={{ marginTop: 12 }}>
        {(['FAMILY', 'FRIENDS'] as const).map((grp) => <button key={grp} type="button" role="radio" aria-checked={paste.group === grp}
          className={paste.group === grp ? 'is-on' : ''} onClick={() => setPaste({ ...paste, group: grp })}>{GROUP_LABEL[grp]}</button>)}
      </div>
    </Modal>}

    {cancelling && <Confirm title="Cancel invitation" danger confirm="Cancel invitation"
      message={<>Cancel <b>{cancelling.guestName}</b>'s invitation? Their QR code stops working at the gate and the place goes back to your limit. They are not emailed about it.</>}
      onConfirm={() => run(async () => setData(await api.post<InvitationList>(`/invitations/${cancelling.id}/cancel`)), 'Invitation cancelled')}
      onClose={() => setCancelling(null)} />}
  </>
}
