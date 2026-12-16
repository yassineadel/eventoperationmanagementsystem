import { find, grade, ms, when } from '../format'
import type { RunSummary } from '../types'

type Props = {
  runs: RunSummary[]
  selected: string | null
  compare: { a: string | null; b: string | null }
  onSelect: (file: string) => void
  onCompare: (slot: 'a' | 'b', file: string) => void
}

/** Every saved run, newest first. Pick one to view, or mark two as Before and After. */
export function HistoryList({ runs, selected, compare, onSelect, onCompare }: Props) {
  if (runs.length === 0) {
    return (
      <aside className="card history">
        <h2>Saved runs</h2>
        <p className="muted">Nothing yet. Your first run is saved to Performance/results automatically.</p>
      </aside>
    )
  }

  return (
    <aside className="card history" aria-labelledby="history-title">
      <div className="card-head">
        <h2 id="history-title">Saved runs</h2>
        <span className="muted">{runs.length}</span>
      </div>
      <ul>
        {runs.map((r) => {
          // A sweep has no "quiet" figure: its entries are settings, not traffic levels of the app
          const headline = find(r.results, 'db', 'normal') ?? (r.sweep ? undefined : r.results[0])
          // The headline grade is what visitors feel: the API at the busiest level that ran
          const busiest = r.sweep ? undefined : find(r.results, 'api', 'spike') ?? find(r.results, 'api', 'heavy') ?? find(r.results, 'db', 'heavy')
          const heavy = find(r.results, 'db', 'heavy') ?? find(r.results, 'api', 'heavy')
          return (
            <li key={r.file} className={selected === r.file ? 'active' : ''}>
              <button type="button" className="history-main" onClick={() => onSelect(r.file)}>
                <strong>{r.label}{r.sweep && <em className="sweep-tag">sweep</em>}</strong>
                <span className="muted">{when(r.startedAt)} · {r.results.length} results{r.status !== 'completed' ? ` · ${r.status}` : ''}</span>
                <span className="history-figures">
                  {headline && <em>quiet {ms(headline.totals.p50)}</em>}
                  {heavy && <em className="hot">heavy {ms(heavy.totals.p50)}</em>}
                  {busiest && (
                    <span className={`grade-chip ${grade(busiest.totals).id}`} title={`${busiest.suite === 'api' ? 'API' : 'Database'} at ${busiest.users} users`}>
                      {grade(busiest.totals).text}
                    </span>
                  )}
                </span>
              </button>
              <div className="ab">
                <button type="button" className={compare.a === r.file ? 'on a' : ''} onClick={() => onCompare('a', r.file)} title="Use as Before">A</button>
                <button type="button" className={compare.b === r.file ? 'on b' : ''} onClick={() => onCompare('b', r.file)} title="Use as After">B</button>
              </div>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
