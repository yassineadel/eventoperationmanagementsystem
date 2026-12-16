import { useState } from 'react'
import { LEVEL_LABEL, LEVEL_ORDER, SUITE_LABEL, TARGET, apdexText, apdexTone, download, errorPct, grade, meetsTarget, ms, num, pct, ratio, toMarkdown, when } from '../format'
import type { LevelResult, Run, SuiteId } from '../types'
import { GroupedBars, LiveChart } from './charts'
import { Kpi } from './Kpi'
import { PoolSweep } from './PoolSweep'

/** Every level against the professional target it must reach: the one-glance "are we there?". */
function Scorecard({ run, suites }: { run: Run; suites: SuiteId[] }) {
  const rows = suites.flatMap((suite) => LEVEL_ORDER.flatMap((level) => {
    const r = run.results.find((x) => x.suite === suite && x.level === level && x.pool == null)
    return r ? [r] : []
  }))
  if (rows.length === 0) return null
  const passed = rows.filter((r) => meetsTarget(r.level, r.totals)).length
  return (
    <div className="scorecard">
      <div className="scorecard-head">
        <div>
          <p className="eyebrow">Professional targets</p>
          <h3>{passed} of {rows.length} levels on target</h3>
        </div>
        <p className="muted">Excellent: p95 &lt; 300 ms, p99 &lt; 1 s, no errors. Good: p95 &lt; 1 s, errors &lt; 0.1%. Apdex T = 300 ms.</p>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Suite · level</th>
              <th className="num">p95</th>
              <th className="num">p99</th>
              <th className="num">Apdex</th>
              <th className="num">Success</th>
              <th className="num">Real visitors</th>
              <th>Grade</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const g = grade(r.totals)
              const ok = meetsTarget(r.level, r.totals)
              return (
                <tr key={`${r.suite}-${r.level}`}>
                  <td><strong>{SUITE_LABEL[r.suite]} · {LEVEL_LABEL[r.level]}</strong> <span className="muted">{num(r.users)} {r.users === 1 ? 'user' : 'users'}</span></td>
                  <td className="num strong">{ms(r.totals.p95)}</td>
                  <td className="num">{ms(r.totals.p99)}</td>
                  <td className={`num tone-${apdexTone(r.totals.apdex)}`}>{apdexText(r.totals.apdex)}</td>
                  <td className="num">{r.totals.count ? `${(100 - errorPct(r.totals)).toFixed(2)}%` : '—'}</td>
                  <td className="num">{r.totals.visitors != null ? num(r.totals.visitors) : '—'}</td>
                  <td><span className={`grade-chip ${g.id}`} title={g.why}>{g.text}</span></td>
                  <td><span className={`target-badge ${ok ? 'pass' : 'miss'}`} title={TARGET[r.level].text}>{ok ? '✓ Pass' : '✕ Miss'}</span> <span className="muted small">{TARGET[r.level].text}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** The plain answer: a quiet-day read vs a busy-day read, per suite. */
function Answer({ run, suite }: { run: Run; suite: SuiteId }) {
  const results = LEVEL_ORDER.map((l) => run.results.find((r) => r.suite === suite && r.level === l && r.pool == null)).filter((r): r is LevelResult => Boolean(r))
  if (results.length === 0) return null
  const quiet = results[0]
  const busy = results.find((r) => r.level === 'heavy') ?? results.at(-1)!
  const same = quiet === busy
  const busyVerdict = grade(busy.totals)

  return (
    <article className={`answer suite-${suite}`}>
      <p className="eyebrow">{SUITE_LABEL[suite]}{suite === 'db' ? ' · pure query time' : ' · what a visitor waits'}</p>
      <div className="answer-pair">
        <div>
          <span className="answer-label">{LEVEL_LABEL[quiet.level]} traffic · {quiet.users} {quiet.users === 1 ? 'user' : 'users'}</span>
          <strong className="answer-number">{ms(quiet.totals.p50)}</strong>
          <span className="muted">median · p95 {ms(quiet.totals.p95)}</span>
        </div>
        {!same && (
          <>
            <div className="answer-arrow" aria-hidden="true">
              <span>{ratio(quiet.totals.p50, busy.totals.p50)}</span>
              <svg viewBox="0 0 60 16"><path d="M2 8h52M46 2l8 6-8 6" /></svg>
              <small>slower</small>
            </div>
            <div>
              <span className="answer-label">{LEVEL_LABEL[busy.level]} traffic · {busy.users} users</span>
              <strong className={`answer-number tone-${busyVerdict.tone}`}>{ms(busy.totals.p50)}</strong>
              <span className="muted">median · p95 {ms(busy.totals.p95)} · {pct(busy.totals.errorRate)} errors</span>
            </div>
          </>
        )}
      </div>
    </article>
  )
}

function LevelDetail({ result }: { result: LevelResult }) {
  const t = result.totals
  const v = grade(t)
  const ok = meetsTarget(result.level, t)
  return (
    <div className="level-detail">
      {result.runner?.saturated && (
        <ul className="warnings">
          <li>The load generator was busy ({result.runner.cpu}% CPU, event-loop lag {ms(result.runner.lagP99)}), so part of these timings is the tester queueing, not the server. Treat them as an upper bound.</li>
        </ul>
      )}
      <div className="kpi-row">
        <Kpi label="Median (p50)" value={ms(t.p50)} />
        <Kpi label="p95" value={ms(t.p95)} accent />
        <Kpi label="p99" value={ms(t.p99)} />
        <Kpi label="Throughput" value={num(t.rps, 1)} unit="req/s" hint={t.visitors != null ? `≈ ${num(t.visitors)} real visitors` : undefined} />
        <Kpi label="Apdex" value={apdexText(t.apdex)} hint="T = 300 ms · 1.00 is perfect" tone={apdexTone(t.apdex)} />
        <Kpi label="Errors" value={pct(t.errorRate)} hint={`${num(t.errors)} of ${num(t.count)}`} tone={errorPct(t) >= 0.1 ? 'bad' : 'good'} />
        <Kpi label="Grade" value={v.text} tone={v.tone} hint={`${ok ? 'Meets' : 'Misses'} target: ${TARGET[result.level].text}`} />
      </div>

      {result.timeline.length > 1 && (
        <LiveChart
          height={240}
          series={[
            { name: 'p95', color: '#2f5bd8', values: result.timeline.map((p) => p.p95) },
            { name: 'Median (p50)', color: '#4c7dff', values: result.timeline.map((p) => p.p50), area: true },
          ]}
          bars={result.timeline.map((p) => p.count)}
        />
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Scenario</th>
              <th className="num">Requests</th>
              <th className="num">Min</th>
              <th className="num">Median</th>
              <th className="num">p95</th>
              <th className="num">p99</th>
              <th className="num">Max</th>
              <th className="num">Errors</th>
            </tr>
          </thead>
          <tbody>
            {result.scenarios.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.label}</strong>
                  {Object.entries(s.errorReasons).map(([reason, count]) => (
                    <span key={reason} className="error-reason">{count}× {reason}</span>
                  ))}
                </td>
                <td className="num">{num(s.count)}</td>
                <td className="num">{ms(s.min)}</td>
                <td className="num strong">{ms(s.p50)}</td>
                <td className="num">{ms(s.p95)}</td>
                <td className="num">{ms(s.p99)}</td>
                <td className="num">{ms(s.max)}</td>
                <td className={`num ${s.errorRate > 0 ? 'tone-bad' : ''}`}>{pct(s.errorRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Everything about one saved run. */
export function ResultsView({ run, file }: { run: Run; file: string }) {
  const suites = run.plan.suites.filter((s) => run.results.some((r) => r.suite === s))
  const [tab, setTab] = useState(0)
  const ordered = suites.flatMap((s) => LEVEL_ORDER.map((l) => run.results.find((r) => r.suite === s && r.level === l && r.pool == null)).filter((r): r is LevelResult => Boolean(r)))
  const active = ordered[Math.min(tab, ordered.length - 1)]

  return (
    <section className="card results" aria-labelledby="results-title">
      <div className="card-head wrap">
        <div>
          <p className="eyebrow">{when(run.startedAt)} · {run.environment.database.host} · pool {run.environment.database.connectionLimit ?? 'default'}</p>
          <h2 id="results-title">
            {run.label}
            <span className={`status-badge ${run.status}`}>{run.status}</span>
          </h2>
        </div>
        <div className="actions">
          <button type="button" className="ghost-btn" onClick={() => download(file.replace(/\.json$/, '.md'), toMarkdown(run))}>Export Markdown</button>
          <button type="button" className="ghost-btn" onClick={() => download(file, JSON.stringify(run, null, 2), 'application/json')}>Download JSON</button>
        </div>
      </div>

      {run.warnings.length > 0 && <ul className="warnings">{run.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

      {run.plan.sweep ? <PoolSweep run={run} /> : <>
      <div className="answers">
        {suites.map((s) => <Answer key={s} run={run} suite={s} />)}
      </div>

      <Scorecard run={run} suites={suites} />

      <div className="bars-grid">
        {suites.map((s) => (
          <div key={s} className="bars-card">
            <h3>{SUITE_LABEL[s]} latency by traffic level</h3>
            <GroupedBars
              labelSeries="p95"
              groups={LEVEL_ORDER.flatMap((l) => {
                const r = run.results.find((x) => x.suite === s && x.level === l && x.pool == null)
                return r
                  ? [{
                      label: LEVEL_LABEL[l],
                      sub: `${r.users} ${r.users === 1 ? 'user' : 'users'}`,
                      values: [
                        { name: 'Median', value: r.totals.p50, color: '#8fb0ff' },
                        { name: 'p95', value: r.totals.p95, color: '#4c7dff' },
                        { name: 'p99', value: r.totals.p99, color: '#2f5bd8' },
                      ],
                    }]
                  : []
              })}
            />
            <div className="legend">
              <span><i style={{ background: '#8fb0ff' }} />Median</span>
              <span><i style={{ background: '#4c7dff' }} />p95</span>
              <span><i style={{ background: '#2f5bd8' }} />p99</span>
            </div>
          </div>
        ))}
      </div>

      <div className="tabs" role="tablist">
        {ordered.map((r, i) => (
          <button key={`${r.suite}-${r.level}`} role="tab" aria-selected={r === active} className={r === active ? 'active' : ''} onClick={() => setTab(i)}>
            {SUITE_LABEL[r.suite]} · {LEVEL_LABEL[r.level]}
          </button>
        ))}
      </div>
      {active && <LevelDetail key={`${active.suite}-${active.level}`} result={active} />}
      </>}
    </section>
  )
}
