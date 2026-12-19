import { LEVEL_LABEL, LEVEL_ORDER, SUITE_LABEL, apdexText, delta, grade, ms, num, pct, when } from '../format'
import type { LevelResult, Run } from '../types'

function Delta({ before, after, higherIsBetter }: { before: number | null; after: number | null; higherIsBetter?: boolean }) {
  const d = delta(before, after, higherIsBetter)
  if (!d) return <span className="delta neutral">-</span>
  return <span className={`delta ${d.neutral ? 'neutral' : d.better ? 'better' : 'worse'}`}>{d.text}</span>
}

/** Before (A) vs After (B): did the change make Hafletna faster? */
export function CompareView({ a, b }: { a: Run; b: Run }) {
  const pairs = (['db', 'api'] as const).flatMap((suite) =>
    LEVEL_ORDER.flatMap((level) => {
      // Pool sweep entries measure settings, not the app, so they are never compared here
      const before = a.results.find((r) => r.suite === suite && r.level === level && r.pool == null)
      const after = b.results.find((r) => r.suite === suite && r.level === level && r.pool == null)
      return before && after ? [{ suite, level, before, after }] : []
    }),
  )
  // Levels were made busier (Heavy 100 → 500, Spike 250 → 1000): different loads are not comparable
  const loadChanged = pairs.filter((p) => p.before.users !== p.after.users)
  const comparable = pairs.filter((p) => p.before.users === p.after.users)

  // Biggest median improvement, for the headline
  const best = comparable
    .map((p) => ({ ...p, d: delta(p.before.totals.p50, p.after.totals.p50) }))
    .filter((p) => p.d)
    .sort((x, y) => x.d!.change - y.d!.change)[0]

  const differentDb = a.environment.database.host !== b.environment.database.host

  return (
    <section className="card compare" aria-labelledby="compare-title">
      <div className="card-head wrap">
        <div>
          <p className="eyebrow">Before vs after</p>
          <h2 id="compare-title">
            <span className="ab-tag a">A</span> {a.label} <span className="vs">vs</span> <span className="ab-tag b">B</span> {b.label}
          </h2>
          <p className="muted">{when(a.startedAt)} → {when(b.startedAt)}</p>
        </div>
        {best?.d && (
          <div className={`compare-headline ${best.d.better ? 'better' : 'worse'}`}>
            <span>{SUITE_LABEL[best.suite]} · {LEVEL_LABEL[best.level]} median</span>
            <strong>{ms(best.before.totals.p50)} → {ms(best.after.totals.p50)}</strong>
            <em>{best.d.text}</em>
          </div>
        )}
      </div>

      {differentDb && <ul className="warnings"><li>These runs used different databases ({a.environment.database.host} vs {b.environment.database.host}), so the difference is not only your change.</li></ul>}
      {loadChanged.length > 0 && (
        <ul className="warnings">
          <li>{loadChanged.map((p) => `${SUITE_LABEL[p.suite]} · ${LEVEL_LABEL[p.level]} (${p.before.users} vs ${p.after.users} users)`).join(', ')} ran with different numbers of users, so their deltas are left out of the headline. Busier is harder: a smaller gain there can still be a big win.</li>
        </ul>
      )}
      {pairs.length === 0 && <p className="muted">These runs share no suite and level{a.plan.sweep || b.plan.sweep ? ' (pool sweeps are compared inside their own results page)' : ''}. Run the same levels again to compare.</p>}

      {pairs.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Suite · level</th>
                <th className="num">Median A → B</th>
                <th className="num">Δ</th>
                <th className="num">p95 A → B</th>
                <th className="num">Δ</th>
                <th className="num">req/s A → B</th>
                <th className="num">Δ</th>
                <th className="num">Errors A → B</th>
                <th className="num">Apdex A → B</th>
                <th>Grade A → B</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map(({ suite, level, before, after }) => (
                <tr key={`${suite}-${level}`}>
                  <td><strong>{SUITE_LABEL[suite]} · {LEVEL_LABEL[level]}</strong> <span className="muted">{before.users === after.users ? `${num(before.users)} users` : `${num(before.users)} → ${num(after.users)} users`}</span></td>
                  <td className="num">{ms(before.totals.p50)} → <b>{ms(after.totals.p50)}</b></td>
                  <td className="num"><Delta before={before.totals.p50} after={after.totals.p50} /></td>
                  <td className="num">{ms(before.totals.p95)} → <b>{ms(after.totals.p95)}</b></td>
                  <td className="num"><Delta before={before.totals.p95} after={after.totals.p95} /></td>
                  <td className="num">{num(before.totals.rps, 1)} → <b>{num(after.totals.rps, 1)}</b></td>
                  <td className="num"><Delta before={before.totals.rps} after={after.totals.rps} higherIsBetter /></td>
                  <td className="num">{pct(before.totals.errorRate)} → <b>{pct(after.totals.errorRate)}</b></td>
                  <td className="num">{apdexText(before.totals.apdex)} → <b>{apdexText(after.totals.apdex)}</b></td>
                  <td className="grade-pair"><span className={`grade-chip ${grade(before.totals).id}`}>{grade(before.totals).text}</span> → <span className={`grade-chip ${grade(after.totals).id}`}>{grade(after.totals).text}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pairs.map(({ suite, level, before, after }) => (
        <details key={`${suite}-${level}-detail`} className="scenario-compare">
          <summary>{SUITE_LABEL[suite]} · {LEVEL_LABEL[level]}: per scenario</summary>
          <ScenarioTable before={before} after={after} />
        </details>
      ))}
    </section>
  )
}

function ScenarioTable({ before, after }: { before: LevelResult; after: LevelResult }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Scenario</th>
            <th className="num">Median A → B</th>
            <th className="num">Δ</th>
            <th className="num">p95 A → B</th>
            <th className="num">Δ</th>
          </tr>
        </thead>
        <tbody>
          {after.scenarios.map((s) => {
            const old = before.scenarios.find((x) => x.id === s.id)
            return (
              <tr key={s.id}>
                <td>{s.label}</td>
                <td className="num">{ms(old?.p50)} → <b>{ms(s.p50)}</b></td>
                <td className="num"><Delta before={old?.p50 ?? null} after={s.p50} /></td>
                <td className="num">{ms(old?.p95)} → <b>{ms(s.p95)}</b></td>
                <td className="num"><Delta before={old?.p95 ?? null} after={s.p95} /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
