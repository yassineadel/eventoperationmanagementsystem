// Upcoming events with their invitation limits, so admins who handle invitations (with or without the
// Events section) can pick an event and invite guests.
import { Link } from 'react-router-dom'
import { api, type EventStatus } from './api'
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Progress } from './ui'
import { dateTime, num } from './format'
import { useLoad } from './hooks'

type InvitationEvent = {
  id: string; name: string; status: EventStatus; startAt: string; invitationQuota: number; sent: number; images: string[]
  venue: { name: string; city: string }
}

export default function InvitationEventsPage() {
  const { data, error, loading, reload } = useLoad(() => api.get<InvitationEvent[]>('/invitations/events'), [])
  if (loading && !data) return <Loading />
  if (error || !data) return <ErrorBox error={error} retry={reload} />

  return <>
    <PageHeader title="Invitations" sub="Free, named invitations for family and friends. Pick an event to set its limit and invite guests." />
    <Card>
      {data.length ? <div className="cx-table-wrap"><table className="cx-table">
        <thead><tr><th>Event</th><th>Date</th><th>Invitations sent</th><th /></tr></thead>
        <tbody>{data.map((e) => <tr key={e.id}>
          <td><span className="cx-two"><span className="cx-strong">{e.name} {e.status === 'DRAFT' && <Badge value="DRAFT" />}</span><span className="cx-muted cx-small">{e.venue.name}, {e.venue.city}</span></span></td>
          <td>{dateTime(e.startAt)}</td>
          <td>{e.invitationQuota ? <span className="cx-two"><Progress value={e.sent} max={e.invitationQuota} /><span className="cx-muted cx-small">{num(e.sent)} of {num(e.invitationQuota)}</span></span>
            : <span className="cx-muted cx-small">No limit set yet</span>}</td>
          <td className="num"><Link className="cx-btn is-small is-primary" to={`/admin/events/${e.id}/invitations`}>{e.invitationQuota ? 'Manage' : 'Set up'}</Link></td>
        </tr>)}</tbody>
      </table></div> : <Empty>No upcoming events. Invitations open as soon as an event is created.</Empty>}
    </Card>
  </>
}
