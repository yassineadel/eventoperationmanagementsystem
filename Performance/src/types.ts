// Shapes the runner (runner/server.mjs) sends. Kept in one place so every view agrees.

export type SuiteId = 'db' | 'api'
export type PoolerMode = 'session' | 'transaction'
export type Sweep = { limits: number[]; modes: PoolerMode[] }
export type LevelId = 'normal' | 'low' | 'heavy' | 'spike'

export type Level = {
  id: LevelId
  label: string
  users: number
  durationMs?: number
  requestsPerScenario?: number
  warmupMs: number
  description: string
}

export type Suite = { id: SuiteId; label: string; description: string }

export type Stats = {
  count: number
  ok: number
  errors: number
  errorRate: number
  rps: number
  min: number | null
  avg: number | null
  p50: number | null
  p90: number | null
  p95: number | null
  p99: number | null
  max: number | null
  /** Added with the professional grading; absent in older saved runs */
  apdex?: number | null
  successRate?: number | null
  /** Throughput × 10 s think time: real people browsing at once that this load stands for */
  visitors?: number
}

/** How busy the load generator was. Saturated means its own delays leaked into the timings. */
export type RunnerLoad = { cpu: number; lagP99: number | null; saturated?: boolean }

export type ScenarioResult = Stats & { id: string; label: string; errorReasons: Record<string, number> }

export type TimelinePoint = { t: number; count: number; errors: number; avg: number | null; p50: number | null; p95: number | null }

export type LevelResult = {
  suite: SuiteId
  /** Set on pool sweep results: the connection limit and pooler this level ran on */
  pool?: number
  mode?: PoolerMode
  level: LevelId
  users: number
  wallMs: number
  aborted: boolean
  runner?: RunnerLoad
  totals: Stats
  scenarios: ScenarioResult[]
  timeline: TimelinePoint[]
}

export type Environment = {
  database: { host: string; port: string | null; local: boolean; connectionLimit: string | null; pgbouncer: boolean; mode: PoolerMode | 'direct' | 'unknown' }
  nodeEnv: string
  perfTestFlag: boolean
  node: string
  platform: string
  cpus: number
}

export type Run = {
  id: string
  label: string
  startedAt: string
  finishedAt: string | null
  status: 'running' | 'completed' | 'stopped' | 'failed'
  error?: string
  plan: { suites: SuiteId[]; levels: LevelId[]; sweep?: Sweep }
  environment: Environment
  levels: Partial<Record<LevelId, Level>>
  warnings: string[]
  results: LevelResult[]
}

export type RunSummary = {
  file: string
  id: string
  label: string
  startedAt: string
  finishedAt: string | null
  status: Run['status']
  database?: string
  sweep?: boolean
  results: { suite: SuiteId; level: LevelId; users: number; totals: Stats; pool?: number; mode?: PoolerMode }[]
}

export type Tick =
  | { phase: 'warmup'; remainingMs: number }
  | { phase: 'measure'; point: TimelinePoint; elapsedMs: number; totalMs: number | null; issued: number; quota: number | null; runner?: RunnerLoad | null }

export type Phase = {
  suite: SuiteId
  level: LevelId | null
  state: 'loading' | 'warmup' | 'measure'
  users?: number
  durationMs?: number | null
  pool?: number
  mode?: PoolerMode
}

export type Status = {
  environment: Environment
  api: { url: string; reachable: boolean; rateLimitActive: boolean | null; error?: string }
  levels: Record<LevelId, Level>
  suites: Suite[]
  running: { run: Run; phase: Phase | null; ticks: Extract<Tick, { phase: 'measure' }>[] } | null
}

export type StreamEvent =
  | { type: 'start'; run: Run }
  | { type: 'phase'; phase: Phase }
  | { type: 'warnings'; warnings: string[] }
  | { type: 'tick'; suite: SuiteId; level: LevelId; tick: Tick }
  | { type: 'level-done'; result: LevelResult }
  | { type: 'error'; message: string }
  | { type: 'done'; run: Run; file: string | null }
