import { useState } from 'react'
import { LEVEL_LABEL, POOLER_LABEL, delta, ms, num, pct } from '../format'
import type { LevelId, LevelResult, PoolerMode, Run } from '../types'
import { GroupedBars } from './charts'

type Entry = LevelResult & { pool: number; mode: PoolerMode }

/**
 * Picks the setting to use: the smallest connection limit whose p95 is within 5% of the best
 * error-free p95. Beyond that point more connections only add load on the database.
 */
export const recommend = (entries: Entry[]) => {
  const clean = entries.filter((e) => e.totals.errorRate === 0 && e.totals.p95 != null)
  if (clean.length === 0) return null
  const best = Math.min(...clean.map((e) => e.totals.p95!))
  return clean
    .filter((e) => e.totals.p95! <= best * 1.05)
    .sort((a, b) => a.pool - b.pool || a.totals.p95! - b.totals.p95!)[0]
}

function Recommendation({ run, level, entries }: { run: Run; level: LevelId; entries: Entry[] }) {
  const pick = recommend(entries)
  const db = run.environment.database
  const current = entries.find((e) => e.mode === db.mode && String(e.pool) === db.connectionLimit)

  if (!pick) {
    return (
      <article className="recommend bad">
        <p className="eyebrow">{LEVEL_LABEL[level]} traffic</p>
        <h3>Every setting had errors</h3>
        <p>Lower the connection limit, or raise the pool size in Supabase (Database → Settings → Connection pooling).</p>
      </article>
    )
  }

  const gain = current && current !== pick ? delta(current.totals.p95, pick.totals.p95) : null
  return (
    <article className="recommend">
      <p className="eyebrow">Recommended for {LEVEL_LABEL[level].toLowerCase()} traffic · {pick.users} users</p>
      <h3>
        {POOLER_LABEL[pick.mode]} · <span>{pick.pool} connections</span>
      </h3>
      <div className="recommend-figures">
        <div><span>Median</span><strong>{ms(pick.totals.p50)}</strong></div>
        <div><span>p95</span><strong>{ms(pick.totals.p95)}</strong></div>
        <div><span>Throughput</span><strong>{num(pick.totals.rps, 0)}<small> req/s</small></strong></div>
        <div><span>Errors</span><strong>0%</strong></div>
      </div>
      <p className="recommend-note">
        {current
          ? current === pick
            ? 'This is already your .env setting.'
            : `Your .env setting (${POOLER_LABEL[current.mode].toLowerCase()}, ${current.pool}) gave p95 ${ms(current.totals.p95)}${gain ? `: this is ${gain.text.replace('-', '')} faster` : ''}.`
          : 'Set it in Backend/.env (DATABASE_URL port and connection_limit) and restart the backend.'}
      </p>
    </article>
  )
}

/** Results of a pool size sweep: one bar group per connection limit, per pooler and level. */
export function PoolSweep({ run }: { run: Run }) {
  const entries = run.results.filter((r): r is Entry => r.pool != null && r.mode != null)
  const levels = run.plan.levels.filter((l) => entries.some((e) => e.level === l))
  const modes = (run.plan.sweep?.modes ?? []).filter((m) => entries.some((e) => e.mode === m))
  const [level, setLevel] = useState<LevelId>(levels.includes('heavy') ? 'heavy' : levels[0])
  const forLevel = entries.filter((e) => e.level === level)
  const top = Math.max(1, ...forLevel.map((e) => e.totals.p95 ?? 0))

  return (
    <div className="sweep">
      {levels.length > 1 && (
        <div className="tabs" role="tablist">
          {levels.map((l) => (
            <button key={l} role="tab" aria-selected={l === level} className={l === level ? 'active' : ''} onClick={() => setLevel(l)}>
              {LEVEL_LABEL[l]} traffic
            </button>
          ))}
        </div>
      )}

      <Recommendation run={run} level={level} entries={forLevel} />

      <div className="bars-grid">
        {modes.map((m) => (
          <div key={m} className="bars-card">
            <h3>{POOLER_LABEL[m]}: latency by connection limit</h3>
            <GroupedBars
              labelSeries="p95"
              groups={forLevel
                .filter((e) => e.mode === m)
                .sort((a, b) => a.pool - b.pool)
                .map((e) => ({
                  label: `${e.pool}`,
                  sub: e.totals.errorRate > 0 ? `${pct(e.totals.errorRate)} errors` : `${num(e.totals.rps, 0)} req/s`,
                  values: [
                    { name: 'Median', value: e.totals.p50, color: '#8fb0ff' },
                    { name: 'p95', value: e.totals.p95, color: e.totals.errorRate > 0 ? '#f0466e' : '#4c7dff' },
                  ],
                }))}
            />
          </div>
        ))}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Pooler</th>
              <th className="num">Connections</th>
              <th className="num">Requests</th>
              <th className="num">req/s</th>
              <th className="num">Median</th>
              <th className="num">p95</th>
              <th className="num">p99</th>
              <th className="num">Errors</th>
              <th>Relative p95</th>
            </tr>
          </thead>
          <tbody>
            {modes.flatMap((m) =>
              forLevel
                .filter((e) => e.mode === m)
                .sort((a, b) => a.pool - b.pool)
                .map((e) => {
                  const reasons = e.scenarios.flatMap((s) => Object.entries(s.errorReasons))
                  return (
                    <tr key={`${m}-${e.pool}`}>
                      <td><strong>{POOLER_LABEL[m]}</strong></td>
                      <td className="num strong">{e.pool}</td>
                      <td className="num">{num(e.totals.count)}</td>
                      <td className="num">{num(e.totals.rps, 1)}</td>
                      <td className="num">{ms(e.totals.p50)}</td>
                      <td className="num">{ms(e.totals.p95)}</td>
                      <td className="num">{ms(e.totals.p99)}</td>
                      <td className={`num ${e.totals.errorRate > 0 ? 'tone-bad' : ''}`}>
                        {pct(e.totals.errorRate)}
                        {reasons.slice(0, 1).map(([r]) => <span key={r} className="error-reason">{r}</span>)}
                      </td>
                      <td>
                        <span className="meter"><i style={{ width: `${((e.totals.p95 ?? 0) / top) * 100}%` }} className={e.totals.errorRate > 0 ? 'bad' : ''} /></span>
                      </td>
                    </tr>
                  )
                }),
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
