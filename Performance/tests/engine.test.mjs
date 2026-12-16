import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LEVELS, Timeline, classifyError, percentile, runLevel, summarize } from '../runner/engine.mjs'

test('percentile uses nearest rank', () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(percentile(sorted, 50), 50)
  assert.equal(percentile(sorted, 95), 95)
  assert.equal(percentile(sorted, 99), 99)
  assert.equal(percentile(sorted, 100), 100)
  assert.equal(percentile([7], 95), 7)
  assert.equal(percentile([], 50), null)
})

test('summarize counts errors and throughput', () => {
  const s = summarize([30, 10, 20], 1, 2000)
  assert.equal(s.count, 4)
  assert.equal(s.ok, 3)
  assert.equal(s.errors, 1)
  assert.equal(s.errorRate, 25)
  assert.equal(s.rps, 2)
  assert.equal(s.min, 10)
  assert.equal(s.avg, 20)
  assert.equal(s.p50, 20)
  assert.equal(s.max, 30)
})

test('summarize handles no successful calls', () => {
  const s = summarize([], 3, 1000)
  assert.equal(s.p50, null)
  assert.equal(s.avg, null)
  assert.equal(s.errorRate, 100)
})

test('timeline groups samples into seconds and fills gaps', () => {
  const t = new Timeline(0)
  t.add(100, 10, false)
  t.add(900, 30, false)
  t.add(2500, 50, true)
  const points = t.points()
  assert.equal(points.length, 3)
  assert.deepEqual(points[0], { t: 0, count: 2, errors: 0, avg: 20, p50: 10, p95: 30 })
  assert.equal(points[1].count, 0)
  assert.equal(points[2].errors, 1)
})

test('classifyError groups known failures', () => {
  assert.match(classifyError(new Error('Timed out fetching a new connection from the connection pool')), /pool timeout/)
  assert.match(classifyError(new Error('FATAL: (EMAXCONNSESSION) max clients reached')), /max clients/)
  assert.equal(classifyError(new Error('HTTP 429 /api/events')), 'HTTP 429 /api/events')
})

test('runLevel meets the request quota on the normal level', async () => {
  let calls = 0
  const scenarios = [
    { id: 'a', label: 'A', run: async () => { calls++ } },
    { id: 'b', label: 'B', run: async () => { calls++; throw new Error('HTTP 500 /b') } },
  ]
  const level = { ...LEVELS.normal, requestsPerScenario: 5 }
  const result = await runLevel({ scenarios, level })
  assert.equal(result.totals.count, 10)
  assert.equal(result.scenarios[0].ok, 5)
  assert.equal(result.scenarios[1].errors, 5)
  assert.deepEqual(result.scenarios[1].errorReasons, { 'HTTP 500 /b': 5 })
  assert.equal(calls, 12) // 2 warm-up calls + 10 measured
})

test('runLevel stops when aborted', async () => {
  const controller = new AbortController()
  const scenarios = [{ id: 'a', label: 'A', run: () => new Promise((r) => setTimeout(r, 5)) }]
  setTimeout(() => controller.abort(), 60)
  const result = await runLevel({ scenarios, level: { id: 'x', users: 3, durationMs: 10_000, warmupMs: 0 }, signal: controller.signal })
  assert.equal(result.aborted, true)
  assert.ok(result.wallMs < 1000)
})

test('withPool changes only the connection limit and pooler', async () => {
  const { withPool } = await import('../runner/db-suite.mjs')
  const session = 'postgresql://u:p@aws-0-x.pooler.supabase.com:5432/postgres?connection_limit=5&pool_timeout=20'
  const limited = new URL(withPool(session, { limit: 15 }))
  assert.equal(limited.searchParams.get('connection_limit'), '15')
  assert.equal(limited.searchParams.get('pool_timeout'), '20')
  assert.equal(limited.port, '5432')
  assert.equal(limited.password, 'p')

  const tx = new URL(withPool(session, { limit: 60, mode: 'transaction' }))
  assert.equal(tx.port, '6543')
  assert.equal(tx.searchParams.get('pgbouncer'), 'true')
  assert.equal(tx.searchParams.get('connection_limit'), '60')

  const back = new URL(withPool(tx.toString(), { mode: 'session' }))
  assert.equal(back.port, '5432')
  assert.equal(back.searchParams.has('pgbouncer'), false)
  assert.equal(back.searchParams.get('connection_limit'), '60')

  const added = new URL(withPool('postgresql://u:p@localhost:5432/db', { limit: 9 }))
  assert.equal(added.searchParams.get('connection_limit'), '9')
})

test('poolerMode recognises Supabase poolers', async () => {
  const { poolerMode } = await import('../runner/db-suite.mjs')
  assert.equal(poolerMode('postgresql://u:p@aws-0-x.pooler.supabase.com:6543/postgres'), 'transaction')
  assert.equal(poolerMode('postgresql://u:p@aws-0-x.pooler.supabase.com:5432/postgres'), 'session')
  assert.equal(poolerMode('postgresql://u:p@localhost:5432/db'), 'direct')
})
