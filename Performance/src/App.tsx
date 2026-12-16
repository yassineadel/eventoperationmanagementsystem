import { useEffect, useState } from 'react'
import { CompareView } from './components/CompareView'
import { Header } from './components/Header'
import { HistoryList } from './components/HistoryList'
import { LivePanel } from './components/LivePanel'
import { ResultsView } from './components/ResultsView'
import { RunPanel } from './components/RunPanel'
import type { Run } from './types'
import { useLab, useRunLoader } from './useLab'

type View = 'run' | 'results' | 'compare'

export default function App() {
  const lab = useLab()
  const loadRun = useRunLoader()
  const [view, setView] = useState<View>('run')
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedRun, setSelectedRun] = useState<Run | null>(null)
  const [compare, setCompare] = useState<{ a: string | null; b: string | null }>({ a: null, b: null })
  const [compareRuns, setCompareRuns] = useState<{ a: Run; b: Run } | null>(null)

  // Default selections: the newest run to view; the two newest to compare (older = A)
  useEffect(() => {
    if (!selected && lab.runs[0]) setSelected(lab.runs[0].file)
    if (!compare.a && !compare.b && lab.runs.length >= 2) setCompare({ a: lab.runs[1].file, b: lab.runs[0].file })
  }, [lab.runs, selected, compare.a, compare.b])

  useEffect(() => {
    if (!selected) return
    let stale = false
    loadRun(selected).then((run) => !stale && setSelectedRun(run)).catch(() => {})
    return () => void (stale = true)
  }, [selected, loadRun])

  useEffect(() => {
    if (!compare.a || !compare.b) return setCompareRuns(null)
    let stale = false
    Promise.all([loadRun(compare.a), loadRun(compare.b)])
      .then(([a, b]) => !stale && setCompareRuns({ a, b }))
      .catch(() => {})
    return () => void (stale = true)
  }, [compare.a, compare.b, loadRun])

  const openRun = (file: string) => {
    setSelected(file)
    setView('results')
  }

  const history = (
    <HistoryList
      runs={lab.runs}
      selected={view === 'results' ? selected : null}
      compare={compare}
      onSelect={openRun}
      onCompare={(slot, file) => {
        setCompare((c) => ({ ...c, [slot]: file }))
        setView('compare')
      }}
    />
  )

  return (
    <div className="shell">
      <Header status={lab.status} connected={lab.connected} onRefresh={lab.refresh} />

      <nav className="views" aria-label="Views">
        {([
          ['run', 'Run & watch', lab.live ? 'live' : null],
          ['results', 'Results', lab.runs.length || null],
          ['compare', 'Compare', null],
        ] as const).map(([id, label, badge]) => (
          <button key={id} type="button" className={view === id ? 'active' : ''} aria-current={view === id} onClick={() => setView(id)}>
            {label}
            {badge != null && <span className={`badge ${badge === 'live' ? 'live' : ''}`}>{badge}</span>}
          </button>
        ))}
      </nav>

      {lab.error && (
        <div className="toast" role="alert">
          <span>{lab.error}</span>
          <button type="button" onClick={lab.dismissError} aria-label="Dismiss">×</button>
        </div>
      )}

      {!lab.connected && !lab.status && (
        <div className="card offline">
          <h2>The runner is not running</h2>
          <p>Start it from the Performance folder, then this page connects on its own:</p>
          <code>npm run dev</code>
        </div>
      )}

      <main>
        {view === 'run' && (
          <div className="layout-run">
            <RunPanel status={lab.status} running={Boolean(lab.live)} onStart={lab.start} onStop={lab.stop} />
            <LivePanel live={lab.live} lastFinished={lab.lastFinished} onOpen={openRun} />
          </div>
        )}

        {view === 'results' && (
          <div className="layout-split">
            {history}
            {selectedRun && selected ? (
              <ResultsView key={selected} run={selectedRun} file={selected} />
            ) : (
              <section className="card empty-card"><h2>No run selected</h2><p className="muted">Run a test or pick one from the list.</p></section>
            )}
          </div>
        )}

        {view === 'compare' && (
          <div className="layout-split">
            {history}
            {compareRuns ? (
              <CompareView a={compareRuns.a} b={compareRuns.b} />
            ) : (
              <section className="card empty-card">
                <h2>Pick two runs</h2>
                <p className="muted">Mark a run <b>A</b> (before your change) and another <b>B</b> (after). The table shows what got faster in green and slower in red.</p>
              </section>
            )}
          </div>
        )}
      </main>

      <footer className="foot">
        Hafletna Performance Lab · read-only tests · results saved in <code>Performance/results</code>
      </footer>
    </div>
  )
}
