// The load engine: runs virtual users against a list of scenarios and measures every call.
// Pure Node, no dependencies, so the numbers are not skewed by a framework.

import { monitorEventLoopDelay } from 'node:perf_hooks'

/** Traffic levels shown in the dashboard. Each timed level starts with an uncounted warm-up. */
export const LEVELS = {
  normal: { id: 'normal', label: 'Normal', users: 1, requestsPerScenario: 50, warmupMs: 0, description: 'One visitor at a time, quiet hours' },
  low: { id: 'low', label: 'Low', users: 5, durationMs: 30_000, warmupMs: 5_000, description: '5 visitors browsing at once' },
  heavy: { id: 'heavy', label: 'Heavy', users: 500, durationMs: 30_000, warmupMs: 5_000, description: '500 visitors at once, a big on-sale' },
  spike: { id: 'spike', label: 'Spike', users: 1000, durationMs: 30_000, warmupMs: 5_000, description: '1,000 visitors in the same second' },
}

/** Apdex threshold: a response under T satisfies, under 4T is tolerated, slower or failed frustrates. */
export const APDEX_T_MS = 300

/**
 * A virtual user clicks again the moment a page arrives; a real visitor reads for about this long
 * first. Throughput × this = how many real people browsing at once the same load stands for.
 */
export const THINK_TIME_S = 10

/** Apdex score 0–1, the industry user-satisfaction index. Failed calls count as frustrated. */
export const apdex = (latencies, errorCount, t = APDEX_T_MS) => {
  const count = latencies.length + errorCount
  if (!count) return null
  let satisfied = 0
  let tolerating = 0
  for (const ms of latencies) {
    if (ms <= t) satisfied++
    else if (ms <= 4 * t) tolerating++
  }
  return Math.round(((satisfied + tolerating / 2) / count) * 1000) / 1000
}

/** One request never waits longer than this; slower calls are counted as timeouts. */
export const REQUEST_TIMEOUT_MS = 15_000

/** Nearest-rank percentile of an ascending array. Empty arrays give null. */
export const percentile = (sorted, p) => {
  if (sorted.length === 0) return null
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

const round = (n) => (n == null ? null : Math.round(n * 10) / 10)

/** Latency statistics for one set of successful calls plus the error count. */
export const summarize = (latencies, errorCount, wallMs) => {
  const sorted = [...latencies].sort((a, b) => a - b)
  const count = sorted.length + errorCount
  const sum = sorted.reduce((s, v) => s + v, 0)
  return {
    count,
    ok: sorted.length,
    errors: errorCount,
    errorRate: count ? round((errorCount / count) * 100) : 0,
    rps: wallMs > 0 ? round((count / wallMs) * 1000) : 0,
    min: round(sorted[0] ?? null),
    avg: sorted.length ? round(sum / sorted.length) : null,
    p50: round(percentile(sorted, 50)),
    p90: round(percentile(sorted, 90)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? null),
    apdex: apdex(sorted, errorCount),
    successRate: count ? Math.round(((count - errorCount) / count) * 10_000) / 100 : null,
    visitors: wallMs > 0 ? Math.round((count / wallMs) * 1000 * THINK_TIME_S) : 0,
  }
}

/**
 * How busy the load generator itself is. When its CPU nears one full core or its event loop
 * lags, timings include the generator's own queueing and must not be trusted.
 */
export const startRunnerMonitor = () => {
  const loop = monitorEventLoopDelay({ resolution: 10 })
  loop.enable()
  let cpu = process.cpuUsage()
  let at = performance.now()
  return {
    sample() {
      const used = process.cpuUsage(cpu)
      const elapsed = performance.now() - at
      cpu = process.cpuUsage()
      at = performance.now()
      const lagP99 = loop.count ? loop.percentile(99) / 1e6 : 0
      loop.reset()
      return { cpu: elapsed > 0 ? Math.round(((used.user + used.system) / 1000 / elapsed) * 100) : 0, lagP99: round(lagP99) }
    },
    stop: () => loop.disable(),
  }
}

/** The generator was saturated: its own delays would show up as server latency. */
export const runnerSaturated = (runner) => Boolean(runner && (runner.cpu >= 90 || runner.lagP99 >= 50))

/** Short, groupable reason for a failed call. */
export const classifyError = (error) => {
  const message = String(error?.message ?? error)
  if (message.includes('Timed out fetching a new connection')) return 'Prisma pool timeout (all connections busy)'
  if (message.includes('EMAXCONN') || message.includes('max clients')) return 'Pooler refused: max clients reached'
  if (message.startsWith('Timeout >')) return message
  if (/^HTTP \d{3}/.test(message)) return message.slice(0, 60)
  if (message.includes('ECONNREFUSED') || message.includes('fetch failed')) return 'Connection refused (is the server running?)'
  return message.trim().split('\n').pop().slice(0, 100)
}

/** Groups per-call samples into one point per second for the live charts. */
export class Timeline {
  constructor(startedAt) {
    this.startedAt = startedAt
    this.buckets = new Map()
  }

  add(at, ms, failed) {
    const second = Math.floor((at - this.startedAt) / 1000)
    let bucket = this.buckets.get(second)
    if (!bucket) this.buckets.set(second, (bucket = { latencies: [], errors: 0 }))
    if (failed) bucket.errors++
    else bucket.latencies.push(ms)
  }

  point(second) {
    const bucket = this.buckets.get(second) ?? { latencies: [], errors: 0 }
    const sorted = [...bucket.latencies].sort((a, b) => a - b)
    const sum = sorted.reduce((s, v) => s + v, 0)
    return {
      t: second,
      count: sorted.length + bucket.errors,
      errors: bucket.errors,
      avg: sorted.length ? round(sum / sorted.length) : null,
      p50: round(percentile(sorted, 50)),
      p95: round(percentile(sorted, 95)),
    }
  }

  points() {
    const last = Math.max(-1, ...this.buckets.keys())
    return Array.from({ length: last + 1 }, (_, s) => this.point(s))
  }
}

const withTimeout = (promise, ms) => {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout >${ms / 1000}s`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * Runs one traffic level. Each virtual user calls the scenarios in turn (offset by its number,
 * so every scenario is under load at the same time) until the time is up or the quota is met.
 *
 * @param {object} options
 * @param {{id: string, label: string, run: () => Promise<unknown>}[]} options.scenarios
 * @param {typeof LEVELS[keyof typeof LEVELS]} options.level
 * @param {(tick: object) => void} [options.onTick] called once a second with live numbers
 * @param {AbortSignal} [options.signal] stops the level early
 */
export const runLevel = async ({ scenarios, level, onTick, signal, now = () => performance.now() }) => {
  const callOnce = async (scenario) => {
    const started = now()
    try {
      await withTimeout(scenario.run(), REQUEST_TIMEOUT_MS)
      return { ms: now() - started, error: null }
    } catch (error) {
      return { ms: now() - started, error }
    }
  }

  // Warm-up: wakes the database and fills connection pools. Nothing here is counted.
  if (level.warmupMs > 0) {
    const until = now() + level.warmupMs
    onTick?.({ phase: 'warmup', remainingMs: level.warmupMs })
    await Promise.all(
      Array.from({ length: level.users }, async (_, u) => {
        let i = u
        while (now() < until && !signal?.aborted) await callOnce(scenarios[i++ % scenarios.length])
      }),
    )
  } else {
    for (const scenario of scenarios) await callOnce(scenario)
  }

  const startedAt = now()
  const timeline = new Timeline(startedAt)
  const perScenario = new Map(scenarios.map((s) => [s.id, { latencies: [], errors: {} }]))
  const quota = level.requestsPerScenario ? level.requestsPerScenario * scenarios.length : Infinity
  let issued = 0
  const deadline = level.durationMs ? startedAt + level.durationMs : Infinity
  const done = () => signal?.aborted || now() >= deadline || issued >= quota

  const record = (scenario, { ms, error }) => {
    const bucket = perScenario.get(scenario.id)
    if (error) {
      const reason = classifyError(error)
      bucket.errors[reason] = (bucket.errors[reason] ?? 0) + 1
    } else bucket.latencies.push(ms)
    timeline.add(now(), ms, Boolean(error))
  }

  const perSecond = startRunnerMonitor()
  const whole = startRunnerMonitor()
  let lastSecond = -1
  const ticker = setInterval(() => {
    const second = Math.floor((now() - startedAt) / 1000) - 1
    if (second <= lastSecond) return
    const runner = perSecond.sample()
    for (let s = lastSecond + 1; s <= second; s++) {
      const total = level.durationMs ?? null
      onTick?.({ phase: 'measure', point: timeline.point(s), elapsedMs: now() - startedAt, totalMs: total, issued, quota: Number.isFinite(quota) ? quota : null, runner })
    }
    lastSecond = second
  }, 250)

  try {
    await Promise.all(
      Array.from({ length: level.users }, async (_, u) => {
        let i = u
        while (!done()) {
          issued++
          const scenario = scenarios[i++ % scenarios.length]
          record(scenario, await callOnce(scenario))
        }
      }),
    )
  } finally {
    clearInterval(ticker)
    perSecond.stop()
  }
  const runner = whole.sample()
  whole.stop()

  const wallMs = now() - startedAt
  const all = []
  let allErrors = 0
  const scenarioResults = scenarios.map((s) => {
    const { latencies, errors } = perScenario.get(s.id)
    const errorCount = Object.values(errors).reduce((a, b) => a + b, 0)
    all.push(...latencies)
    allErrors += errorCount
    return { id: s.id, label: s.label, ...summarize(latencies, errorCount, wallMs), errorReasons: errors }
  })

  return {
    level: level.id,
    users: level.users,
    wallMs: Math.round(wallMs),
    aborted: Boolean(signal?.aborted),
    runner: { ...runner, saturated: runnerSaturated(runner) },
    totals: summarize(all, allErrors, wallMs),
    scenarios: scenarioResults,
    timeline: timeline.points(),
  }
}
