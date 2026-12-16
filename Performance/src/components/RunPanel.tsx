import { useState } from 'react'
import type { StartOptions } from '../api'
import { LEVEL_ORDER, POOLER_LABEL } from '../format'
import type { LevelId, PoolerMode, Status, SuiteId } from '../types'

type Props = {
  status: Status | null
  running: boolean
  onStart: (options: StartOptions) => void
  onStop: () => void
}

type Mode = 'standard' | 'sweep'

const LEVEL_ICON: Record<LevelId, string> = { normal: '☾', low: '◔', heavy: '◕', spike: '⚡' }
const SWEEP_LIMITS = [5, 10, 15, 20, 30, 60, 100]
const POOLER_NOTE: Record<PoolerMode, string> = {
  session: 'Port 5432 · one real Postgres connection per client · ~1 round trip per query',
  transaction: 'Port 6543 · connections shared per transaction · pgbouncer mode, ~5 round trips per query',
}

/** Pick what to test, confirm it is safe, press Run. */
export function RunPanel({ status, running, onStart, onStop }: Props) {
  const [mode, setMode] = useState<Mode>('standard')
  const [label, setLabel] = useState('Baseline')
  const [suites, setSuites] = useState<SuiteId[]>(['db', 'api'])
  const [levels, setLevels] = useState<LevelId[]>(['normal', 'low', 'heavy'])
  const [sweepLevels, setSweepLevels] = useState<LevelId[]>(['heavy'])
  const [limits, setLimits] = useState<number[]>([5, 10, 15, 30, 60])
  const [poolers, setPoolers] = useState<PoolerMode[]>(['session', 'transaction'])
  const [confirmed, setConfirmed] = useState(false)

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])
  const sweeping = mode === 'sweep'
  const activeLevels = sweeping ? sweepLevels : levels
  const apiOffline = !sweeping && suites.includes('api') && status?.api.reachable === false

  const estimate = () => {
    if (!status) return null
    const perStep = activeLevels.reduce((sum, id) => {
      const l = status.levels[id]
      // Normal is a request count, not a duration: 5 scenarios × N calls at roughly 250 ms on a cloud database
      return sum + (l.durationMs ? (l.durationMs + l.warmupMs) / 1000 : (l.requestsPerScenario ?? 50) * 5 * 0.25)
    }, 0)
    const steps = sweeping ? limits.length * poolers.length : suites.length
    const seconds = perStep * steps + (sweeping ? steps * 6 : 0) // a sweep rebuilds the client each step
    return seconds < 90 ? `about ${Math.ceil(seconds)} s` : `about ${Math.ceil(seconds / 60)} min`
  }

  const ready = sweeping ? limits.length > 0 && poolers.length > 0 : suites.length > 0
  const canRun = !running && confirmed && ready && activeLevels.length > 0 && !apiOffline

  const start = () =>
    onStart({
      label,
      suites: sweeping ? ['db'] : suites,
      levels: activeLevels,
      confirmNotProduction: confirmed,
      ...(sweeping ? { sweep: { limits, modes: poolers } } : {}),
    })

  const switchMode = (next: Mode) => {
    setMode(next)
    if (next === 'sweep' && label === 'Baseline') setLabel('Pool sweep')
    if (next === 'standard' && label === 'Pool sweep') setLabel('Baseline')
  }

  return (
    <section className="card run-panel" aria-labelledby="run-title">
      <div className="card-head">
        <h2 id="run-title">New test run</h2>
        <span className="muted">{estimate() && `Takes ${estimate()}`}</span>
      </div>

      <div className="segmented" role="tablist" aria-label="Run type">
        <button type="button" role="tab" aria-selected={!sweeping} className={!sweeping ? 'active' : ''} onClick={() => switchMode('standard')}>
          Standard run
        </button>
        <button type="button" role="tab" aria-selected={sweeping} className={sweeping ? 'active' : ''} onClick={() => switchMode('sweep')}>
          Pool size sweep
        </button>
      </div>

      <label className="field">
        <span>Name this run</span>
        <input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Baseline, After parallel queries" />
      </label>

      {sweeping ? (
        <>
          <p className="sweep-intro">
            Runs the <b>Database</b> suite once for every pooler × connection limit below, to find the setting
            that serves the most visitors the fastest. Your <code>.env</code> is not changed.
          </p>
          <fieldset className="field">
            <legend>Poolers</legend>
            <div className="choice-grid two">
              {(['session', 'transaction'] as const).map((m) => (
                <button key={m} type="button" className={`choice ${poolers.includes(m) ? 'selected' : ''}`} aria-pressed={poolers.includes(m)} onClick={() => setPoolers(toggle(poolers, m))}>
                  <strong>{POOLER_LABEL[m]}</strong>
                  <small>{POOLER_NOTE[m]}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="field">
            <legend>Connection limits</legend>
            <div className="chip-row">
              {SWEEP_LIMITS.map((n) => (
                <button key={n} type="button" className={`chip ${limits.includes(n) ? 'selected' : ''}`} aria-pressed={limits.includes(n)} onClick={() => setLimits(toggle(limits, n).sort((a, b) => a - b))}>
                  {n}
                </button>
              ))}
            </div>
            <p className="hint">
              Current setting: <b>{status?.environment.database.connectionLimit ?? 'Prisma default'}</b> on the {status ? POOLER_LABEL[status.environment.database.mode as PoolerMode] ?? 'direct connection' : '…'}.
              The session pooler refuses more clients than your Supabase pool size; those refusals show up as errors.
            </p>
          </fieldset>
        </>
      ) : (
        <fieldset className="field">
          <legend>What to measure</legend>
          <div className="choice-grid two">
            {status?.suites.map((s) => (
              <button key={s.id} type="button" className={`choice ${suites.includes(s.id) ? 'selected' : ''}`} aria-pressed={suites.includes(s.id)} onClick={() => setSuites(toggle(suites, s.id))}>
                <strong>{s.label}</strong>
                <small>{s.description}</small>
              </button>
            ))}
          </div>
          {apiOffline && <p className="hint warn">The backend is offline. Start it (Backend: npm run dev), or untick API.</p>}
        </fieldset>
      )}

      <fieldset className="field">
        <legend>Traffic levels</legend>
        <div className="choice-grid">
          {status && LEVEL_ORDER.filter((id) => !sweeping || id === 'heavy' || id === 'spike').map((id) => {
            const l = status.levels[id]
            const on = activeLevels.includes(id)
            const set = sweeping ? setSweepLevels : setLevels
            return (
              <button key={id} type="button" className={`choice level level-${id} ${on ? 'selected' : ''}`} aria-pressed={on} onClick={() => set(toggle(activeLevels, id))}>
                <span className="level-icon" aria-hidden="true">{LEVEL_ICON[id]}</span>
                <strong>{l.label}</strong>
                <b>{l.users.toLocaleString('en-US')} {l.users === 1 ? 'user' : 'users'}</b>
                <small>{l.description}</small>
              </button>
            )
          })}
        </div>
      </fieldset>

      <label className="confirm">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>
          <strong>{status?.environment.database.host ?? 'This database'}</strong> is a development database, not production.
          The test only reads, but heavy levels put real load on it.
        </span>
      </label>

      {running ? (
        <button type="button" className="primary-btn stop" onClick={onStop}>Stop run</button>
      ) : (
        <button type="button" className="primary-btn" disabled={!canRun} onClick={start}>
          {sweeping ? 'Run sweep' : 'Run test'}
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4l7 6-7 6" /></svg>
        </button>
      )}
    </section>
  )
}
