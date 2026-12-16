import { LEVEL_LABEL, SUITE_LABEL, THINK_TIME_S, TARGET, gradeOf, ms, num, pct } from '../format'
import type { Live } from '../useLab'
import type { Run } from '../types'
import { LiveChart } from './charts'
import { Kpi } from './Kpi'

type Props = { live: Live | null; lastFinished: { run: Run; file: string | null } | null; onOpen: (file: string) => void }

/** What is happening right now: phase, progress, live latency and throughput. */
export function LivePanel({ live, lastFinished, onOpen }: Props) {
  if (!live) {
    return (
      <section className="card live-panel idle">
        {lastFinished ? (
          <div className="finished">
            <span className={`status-badge ${lastFinished.run.status}`}>{lastFinished.run.status}</span>
            <h2>{lastFinished.run.label}</h2>
            <p className="muted">{lastFinished.run.results.length} level results saved{lastFinished.run.error ? ` · ${lastFinished.run.error}` : ''}.</p>
            {lastFinished.file && (
              <button type="button" className="primary-btn" onClick={() => onOpen(lastFinished.file!)}>See the results</button>
            )}
          </div>
        ) : (
          <div className="empty">
            <div className="pulse-ring" aria-hidden="true" />
            <h2>Ready when you are</h2>
            <p className="muted">Pick the suites and traffic levels, then press Run. Live latency streams in here every second.</p>
          </div>
        )}
      </section>
    )
  }

  const { phase, points, run } = live
  const recent = points.slice(-5)
  const sum = (key: 'count' | 'errors') => recent.reduce((s, p) => s + p[key], 0)
  const rps = recent.length ? sum('count') / recent.length : null
  const errRate = recent.length && sum('count') ? (sum('errors') / sum('count')) * 100 : 0
  // A second in which no call finished has no latency; show the latest second that has one
  const last = [...points].reverse().find((p) => p.p50 != null)
  const progress = live.totalMs ? Math.min(1, live.elapsedMs / live.totalMs) : live.quota ? Math.min(1, live.issued / live.quota) : 0
  const step = run.results.length + 1
  const steps = (run.plan.sweep ? run.plan.sweep.limits.length * run.plan.sweep.modes.length : run.plan.suites.length) * run.plan.levels.length
  // Live seconds only know p95, so it stands in for p99 here; the saved result grades with the real p99
  const v = gradeOf(last?.p95 ?? null, last?.p95 ?? null, errRate)
  const target = phase?.level ? TARGET[phase.level] : null
  const busyRunner = live.runner && (live.runner.cpu >= 90 || (live.runner.lagP99 ?? 0) >= 50)

  return (
    <section className="card live-panel" aria-live="polite">
      <div className="card-head">
        <div>
          <p className="eyebrow">Step {Math.min(step, steps)} of {steps} · {run.label}</p>
          <h2>
            {phase ? `${SUITE_LABEL[phase.suite]}${phase.level ? ` · ${LEVEL_LABEL[phase.level]}` : ''}` : 'Starting…'}
            {phase?.pool != null && <span className="users-chip pool-chip">{phase.mode} · {phase.pool} connections</span>}
            {phase?.users != null && <span className="users-chip">{phase.users} {phase.users === 1 ? 'user' : 'users'}</span>}
          </h2>
        </div>
        <span className={`phase-pill ${phase?.state ?? 'loading'}`}>
          <i />
          {phase?.state === 'loading' ? 'Loading suite' : phase?.state === 'warmup' ? 'Warming up' : 'Measuring'}
        </span>
      </div>

      <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      {run.warnings.length > 0 && (
        <ul className="warnings">
          {run.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}

      {busyRunner && phase?.state === 'measure' && (
        <ul className="warnings">
          <li>The load generator itself is at {live.runner!.cpu}% CPU (event-loop lag {ms(live.runner!.lagP99)}). Part of these timings is the tester queueing, not the server. Close other apps or treat this level's numbers as an upper bound.</li>
        </ul>
      )}

      <div className="kpi-row">
        <Kpi label="Median now" value={ms(last?.p50)} hint="p50 of the latest second" />
        <Kpi label="p95 now" value={ms(last?.p95)} hint="95% of calls were faster" accent />
        <Kpi label="Throughput" value={num(rps, 1)} unit="req/s" hint={rps ? `≈ ${num(rps * THINK_TIME_S)} real visitors` : 'last 5 seconds'} />
        <Kpi label="Errors" value={pct(errRate)} hint="last 5 seconds" tone={errRate >= 0.1 ? 'bad' : 'good'} />
        <Kpi label="Grade now" value={v.text} tone={v.tone} hint={target ? `Target: ${target.text}` : undefined} />
      </div>

      {points.length < 2 ? (
        <div className="chart-waiting">
          <div className="pulse-ring" aria-hidden="true" />
          <p>
            {phase?.state === 'loading'
              ? 'Loading the suite: compiling Backend services and opening connections…'
              : phase?.state === 'warmup'
                ? 'Warming up: waking the database and filling connection pools. These seconds are not counted.'
                : 'Collecting the first seconds of data…'}
          </p>
        </div>
      ) : (
        <LiveChart
          series={[
            { name: 'p95', color: '#2f5bd8', values: points.map((p) => p.p95) },
            { name: 'Median (p50)', color: '#4c7dff', values: points.map((p) => p.p50), area: true },
          ]}
          bars={points.map((p) => p.count)}
        />
      )}

      {run.results.length > 0 && (
        <div className="done-strip">
          {run.results.map((r) => (
            <span key={`${r.suite}-${r.level}-${r.mode}-${r.pool}`} className="done-chip">
              <b>{r.pool != null ? `${r.mode} ${r.pool}` : SUITE_LABEL[r.suite]} · {LEVEL_LABEL[r.level]}</b> p50 {ms(r.totals.p50)} · p95 {ms(r.totals.p95)}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
