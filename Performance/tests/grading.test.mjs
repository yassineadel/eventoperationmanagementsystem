import { test } from 'node:test'
import assert from 'node:assert/strict'
import { APDEX_T_MS, LEVELS, THINK_TIME_S, apdex, runnerSaturated, summarize } from '../runner/engine.mjs'
import { TARGET, THINK_TIME_S as UI_THINK_TIME_S, errorPct, grade, meetsTarget } from '../src/format.ts'

const stats = (p95, p99, errors = 0, count = 10_000) => ({ p95, p99, errors, count })

test('levels are the professional loads', () => {
  assert.equal(LEVELS.heavy.users, 500)
  assert.equal(LEVELS.spike.users, 1000)
  assert.equal(THINK_TIME_S, UI_THINK_TIME_S)
})

test('apdex counts satisfied, half of tolerating, and failures as frustrated', () => {
  assert.equal(APDEX_T_MS, 300)
  // 2 satisfied (≤300), 1 tolerating (≤1200), 1 frustrated, 1 error → (2 + 0.5) / 5
  assert.equal(apdex([100, 300, 900, 5000], 1), 0.5)
  assert.equal(apdex([50, 60], 0), 1)
  assert.equal(apdex([], 0), null)
})

test('summarize adds success rate and equivalent real visitors', () => {
  const s = summarize([100, 200, 300], 1, 1000) // 4 calls in 1 s
  assert.equal(s.successRate, 75)
  assert.equal(s.visitors, 4 * THINK_TIME_S)
})

test('grades follow the professional thresholds', () => {
  assert.equal(grade(stats(250, 900)).id, 'excellent')
  assert.equal(grade(stats(250, 1200)).id, 'good') // p99 over 1 s is no longer excellent
  assert.equal(grade(stats(250, 900, 1)).id, 'good') // one error out of 10,000 = 0.01%
  assert.equal(grade(stats(900, 2000)).id, 'good')
  assert.equal(grade(stats(900, 2000, 10)).id, 'poor') // 0.1% errors
  assert.equal(grade(stats(1500, 3000)).id, 'poor')
  assert.equal(grade(stats(500, 900, 600)).id, 'breaking') // 6% errors
  assert.equal(grade(stats(12_000, 15_000)).id, 'breaking')
  assert.equal(grade(stats(null, null, 0, 0)).id, 'breaking') // nothing came back
})

test('errorPct is exact even where the saved rate rounds to 0', () => {
  assert.equal(errorPct({ errors: 4, count: 10_000 }), 0.04)
})

test('targets: Heavy must be excellent, Spike at least good', () => {
  assert.equal(TARGET.heavy.grade, 'excellent')
  assert.equal(TARGET.spike.grade, 'good')
  assert.equal(meetsTarget('heavy', stats(280, 800)), true)
  assert.equal(meetsTarget('heavy', stats(320, 800)), false)
  assert.equal(meetsTarget('spike', stats(800, 1500)), true)
  assert.equal(meetsTarget('spike', stats(800, 1500, 50)), false)
})

test('a busy load generator is flagged', () => {
  assert.equal(runnerSaturated({ cpu: 95, lagP99: 5 }), true)
  assert.equal(runnerSaturated({ cpu: 40, lagP99: 80 }), true)
  assert.equal(runnerSaturated({ cpu: 40, lagP99: 5 }), false)
})
