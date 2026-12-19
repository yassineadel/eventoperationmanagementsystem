import type { LevelId, LevelResult, PoolerMode, Run, Stats, SuiteId } from './types'

export const LEVEL_ORDER: LevelId[] = ['normal', 'low', 'heavy', 'spike']
export const SUITE_LABEL: Record<SuiteId, string> = { db: 'Database', api: 'API' }
export const LEVEL_LABEL: Record<LevelId, string> = { normal: 'Normal', low: 'Low', heavy: 'Heavy', spike: 'Spike' }

/** 84 ms, 1.24 s, 12.4 s */
export const ms = (value: number | null | undefined) => {
  if (value == null) return '-'
  if (value === 0) return '0 ms'
  if (value < 1) return `${value.toFixed(2)} ms`
  if (value < 1000) return `${Math.round(value)} ms`
  return `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`
}

export const num = (value: number | null | undefined, digits = 0) =>
  value == null ? '-' : value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })

export const pct = (value: number | null | undefined) => (value == null ? '-' : `${num(value, value < 10 && value > 0 ? 1 : 0)}%`)

export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** How many times slower b is than a, e.g. "6.2×". */
export const ratio = (a: number | null, b: number | null) => (a && b ? `${(b / a).toFixed(b / a < 10 ? 1 : 0)}×` : '-')

/**
 * Change from before to after. For latency lower is better; for throughput higher is better.
 * Returns the percentage and whether the change is an improvement.
 */
export const delta = (before: number | null, after: number | null, higherIsBetter = false) => {
  if (before == null || after == null || before === 0) return null
  const change = ((after - before) / before) * 100
  const better = higherIsBetter ? change > 0 : change < 0
  const neutral = Math.abs(change) < 3
  return { change, better, neutral, text: `${change > 0 ? '+' : ''}${change.toFixed(Math.abs(change) < 10 ? 1 : 0)}%` }
}

/**
 * A normal suite result; pool sweep entries (which carry `pool`) are never matched. Pass users to
 * match only the same load, so a 100-user Heavy is never compared with a 500-user one.
 */
export const find = <T extends { suite: SuiteId; level: LevelId; users: number; totals: Stats; pool?: number }>(results: T[], suite: SuiteId, level: LevelId, users?: number) =>
  results.find((r) => r.suite === suite && r.level === level && r.pool == null && (users == null || r.users === users))

export const POOLER_LABEL: Record<PoolerMode, string> = { session: 'Session pooler', transaction: 'Transaction pooler' }

/** Seconds a real visitor reads between clicks (runner/engine.mjs THINK_TIME_S). */
export const THINK_TIME_S = 10

// ─── Professional grading ───────────────────────────────────────────────────
// Service targets public sites and APIs commonly hold themselves to: p95 under 300 ms, p99 under
// 1 s and 99.9% of calls succeeding. Grades are strict on purpose; see HOW-IT-WORKS.md §2.

export type GradeId = 'excellent' | 'good' | 'poor' | 'breaking'
export type Tone = 'good' | 'ok' | 'warn' | 'bad'
export type Grade = { id: GradeId; text: string; tone: Tone; why: string }

const RANK: Record<GradeId, number> = { breaking: 0, poor: 1, good: 2, excellent: 3 }

/** Exact error percentage (the saved errorRate is rounded, which would hide 0.04%). */
export const errorPct = (t: Pick<Stats, 'errors' | 'count'>) => (t.count ? (t.errors / t.count) * 100 : 0)

/** Excellent: p95 < 300 ms, p99 < 1 s, no errors. Good: p95 < 1 s, errors < 0.1%. */
export const gradeOf = (p95v: number | null, p99v: number | null, err: number): Grade => {
  const p95 = p95v ?? Infinity
  const p99 = p99v ?? Infinity
  if (err >= 5 || p95 > 10_000) return { id: 'breaking', text: 'Breaking', tone: 'bad', why: err >= 5 ? `${err.toFixed(1)}% of calls failed` : 'p95 over 10 s' }
  if (p95 < 300 && p99 < 1000 && err === 0) return { id: 'excellent', text: 'Excellent', tone: 'good', why: 'p95 < 300 ms, p99 < 1 s, no errors' }
  if (p95 < 1000 && err < 0.1) return { id: 'good', text: 'Good', tone: 'ok', why: 'p95 < 1 s, errors < 0.1%' }
  return { id: 'poor', text: 'Poor', tone: 'warn', why: err >= 0.1 ? `${err.toFixed(2)}% errors (target < 0.1%)` : `p95 ${ms(p95v)} (target < 1 s)` }
}

export const grade = (t: Pick<Stats, 'p95' | 'p99' | 'errors' | 'count'>) => gradeOf(t.p95, t.p99, errorPct(t))

/** The grade each traffic level must reach. Busy levels hold the same bar as a quiet one, except Spike. */
export const TARGET: Record<LevelId, { grade: GradeId; text: string }> = {
  normal: { grade: 'excellent', text: 'p95 < 300 ms · 0% errors' },
  low: { grade: 'excellent', text: 'p95 < 300 ms · 0% errors' },
  heavy: { grade: 'excellent', text: 'p95 < 300 ms · 0% errors' },
  spike: { grade: 'good', text: 'p95 < 1 s · errors < 0.1%' },
}

export const meetsTarget = (level: LevelId, t: Pick<Stats, 'p95' | 'p99' | 'errors' | 'count'>) => RANK[grade(t).id] >= RANK[TARGET[level].grade]

/** 0.97 → "0.97". Apdex ≥ 0.94 is excellent, ≥ 0.85 good, ≥ 0.70 fair, below that poor. */
export const apdexText = (value: number | null | undefined) => (value == null ? '-' : value.toFixed(2))
export const apdexTone = (value: number | null | undefined): Tone =>
  value == null ? 'ok' : value >= 0.94 ? 'good' : value >= 0.85 ? 'ok' : value >= 0.7 ? 'warn' : 'bad'

/** Markdown summary of a run, for reports and pull requests. */
export const toMarkdown = (run: Run) => {
  const lines = [
    `# ${run.label}`,
    '',
    `${when(run.startedAt)} · ${run.status} · database \`${run.environment.database.host}\` · pool ${run.environment.database.connectionLimit ?? 'default'} connections`,
    '',
    '| Suite | Level | Users | Requests | req/s | Real visitors | p50 | p95 | p99 | Apdex | Errors | Grade | Target |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...run.results.map(
      (r: LevelResult) =>
        `| ${SUITE_LABEL[r.suite]}${r.pool ? ` · ${r.mode} pool ${r.pool}` : ''} | ${LEVEL_LABEL[r.level]} | ${r.users} | ${r.totals.count} | ${num(r.totals.rps, 1)} | ${num(r.totals.visitors)} | ${ms(r.totals.p50)} | ${ms(r.totals.p95)} | ${ms(r.totals.p99)} | ${apdexText(r.totals.apdex)} | ${pct(r.totals.errorRate)} | ${grade(r.totals).text} | ${r.pool ? '-' : meetsTarget(r.level, r.totals) ? 'pass' : 'miss'} |`,
    ),
    '',
  ]
  for (const r of run.results) {
    lines.push(`## ${SUITE_LABEL[r.suite]} · ${LEVEL_LABEL[r.level]} (${r.users} users)`, '', '| Scenario | Requests | p50 | p95 | p99 | Errors |', '|---|---|---|---|---|---|')
    for (const s of r.scenarios) lines.push(`| ${s.label} | ${s.count} | ${ms(s.p50)} | ${ms(s.p95)} | ${ms(s.p99)} | ${pct(s.errorRate)} |`)
    lines.push('')
  }
  return lines.join('\n')
}

export const download = (name: string, text: string, type = 'text/markdown') => {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  URL.revokeObjectURL(url)
}
