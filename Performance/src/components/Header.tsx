import type { Status } from '../types'

type Props = { status: Status | null; connected: boolean; onRefresh: () => void }

/** Brand bar plus a live read-out of what is about to be tested. */
export function Header({ status, connected, onRefresh }: Props) {
  const db = status?.environment.database
  const api = status?.api

  return (
    <header className="hero">
      <div className="hero-glow" aria-hidden="true" />
      <div className="hero-top">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32"><path d="M6 22l6-7 4 3 6-9 4 4" /></svg>
          </span>
          <div>
            <p className="eyebrow">Hafletna</p>
            <h1>Performance Lab</h1>
          </div>
        </div>
        <span className={`conn ${connected ? 'on' : 'off'}`}>
          <i />
          {connected ? 'Runner connected' : 'Runner offline'}
        </span>
      </div>

      <p className="hero-lead">
        How long does Hafletna take to read data on a quiet day, and how long when everyone arrives at once?
        Run a test, watch it live, and compare before and after each improvement.
      </p>

      <div className="env-strip">
        <div className="env-pill">
          <span>Database</span>
          <strong>{db?.host ?? '…'}</strong>
          {db && <em className={db.local ? 'tag-good' : 'tag-info'}>{db.local ? 'local' : 'cloud'}</em>}
        </div>
        <div className="env-pill">
          <span>Connection pool</span>
          <strong>{db?.connectionLimit ? `${db.connectionLimit} connections` : 'Prisma default'}</strong>
          {db && (db.mode === 'session' || db.mode === 'transaction') && <em className="tag-info">{db.mode} pooler</em>}
        </div>
        <div className="env-pill">
          <span>Backend API</span>
          <strong>{api?.url ?? '…'}</strong>
          {api && <em className={api.reachable ? 'tag-good' : 'tag-bad'}>{api.reachable ? 'online' : 'offline'}</em>}
        </div>
        <div className="env-pill">
          <span>Rate limiter</span>
          <strong>{api?.rateLimitActive == null ? 'unknown' : api.rateLimitActive ? 'on (will cap load)' : 'skipped for tests'}</strong>
          {api?.rateLimitActive != null && <em className={api.rateLimitActive ? 'tag-warn' : 'tag-good'}>{api.rateLimitActive ? 'PERF_TEST off' : 'PERF_TEST on'}</em>}
        </div>
        <button type="button" className="ghost-btn" onClick={onRefresh}>Refresh</button>
      </div>
    </header>
  )
}
