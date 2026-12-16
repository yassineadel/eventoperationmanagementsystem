// The Performance Lab runner: a small local HTTP server the dashboard controls.
// Binds to 127.0.0.1 only. Streams live numbers over Server-Sent Events and saves every run
// as JSON in Performance/results/.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LEVELS, runLevel } from './engine.mjs'
import { describeDatabase, disconnectDb, loadDbSuite, readBackendEnv } from './db-suite.mjs'
import { loadApiSuite, probeApi } from './api-suite.mjs'

const PORT = Number(process.env.PERF_RUNNER_PORT ?? 4100)
const here = path.dirname(fileURLToPath(import.meta.url))
export const RESULTS_DIR = path.resolve(here, '..', 'results')
const SUITES = {
  db: { id: 'db', label: 'Database', description: 'Backend services straight to PostgreSQL: pure query time', load: loadDbSuite },
  api: { id: 'api', label: 'API', description: 'Full HTTP request to the local backend: what a visitor feels', load: loadApiSuite },
}
const FILE_PATTERN = /^[\w.+-]+\.json$/

fs.mkdirSync(RESULTS_DIR, { recursive: true })

/** @type {Set<http.ServerResponse>} */
const clients = new Set()
let current = null // the run in progress, if any

const broadcast = (event) => {
  const line = `data: ${JSON.stringify(event)}\n\n`
  for (const res of clients) res.write(line)
}

const environment = () => {
  const env = readBackendEnv()
  return {
    database: describeDatabase(env),
    nodeEnv: env.NODE_ENV ?? 'development',
    perfTestFlag: env.PERF_TEST === 'true',
    node: process.version,
    platform: `${os.type()} ${os.release()}`,
    cpus: os.cpus().length,
  }
}

const summaryOf = (run, file) => ({
  file,
  id: run.id,
  label: run.label,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  status: run.status,
  database: run.environment?.database?.host,
  sweep: Boolean(run.plan?.sweep),
  results: run.results.map(({ suite, level, users, totals, pool, mode }) => ({ suite, level, users, totals, pool, mode })),
})

const listRuns = () =>
  fs
    .readdirSync(RESULTS_DIR)
    .filter((f) => FILE_PATTERN.test(f))
    .map((file) => {
      try {
        return summaryOf(JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, file), 'utf8')), file)
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/**
 * One step of the run: a suite, and for a pool sweep a pooler mode and connection limit.
 * A normal run is one step per suite on the .env database settings.
 */
const stepsFor = (suites, sweep) =>
  sweep
    ? sweep.modes.flatMap((mode) => sweep.limits.map((limit) => ({ suite: 'db', pool: { mode, limit } })))
    : suites.map((suite) => ({ suite, pool: null }))

const startRun = ({ label, suites, levels, sweep }) => {
  const controller = new AbortController()
  const startedAt = new Date().toISOString()
  const run = {
    id: `${startedAt.replace(/[:.]/g, '-')}`,
    label: label || 'Untitled run',
    startedAt,
    finishedAt: null,
    status: 'running',
    plan: { suites, levels, ...(sweep ? { sweep } : {}) },
    environment: environment(),
    levels: Object.fromEntries(levels.map((l) => [l, LEVELS[l]])),
    warnings: [],
    results: [],
  }
  current = { run, controller, phase: null, ticks: [] }
  broadcast({ type: 'start', run })

  ;(async () => {
    try {
      for (const { suite: suiteId, pool } of stepsFor(suites, sweep)) {
        if (controller.signal.aborted) break
        const suite = SUITES[suiteId]
        const tag = pool ? { pool: pool.limit, mode: pool.mode } : {}
        current.phase = { suite: suiteId, level: null, state: 'loading', ...tag }
        broadcast({ type: 'phase', phase: current.phase })
        const { scenarios, warnings } = await suite.load(pool ?? undefined)
        for (const w of warnings) if (!run.warnings.includes(w)) run.warnings.push(w)
        if (warnings.length) broadcast({ type: 'warnings', warnings: run.warnings })

        for (const levelId of levels) {
          if (controller.signal.aborted) break
          const level = LEVELS[levelId]
          current.ticks = []
          current.phase = { suite: suiteId, level: levelId, state: level.warmupMs ? 'warmup' : 'measure', users: level.users, durationMs: level.durationMs ?? null, ...tag }
          broadcast({ type: 'phase', phase: current.phase })

          const result = await runLevel({
            scenarios,
            level,
            signal: controller.signal,
            onTick: (tick) => {
              if (tick.phase === 'measure' && current.phase.state !== 'measure') {
                current.phase = { ...current.phase, state: 'measure' }
                broadcast({ type: 'phase', phase: current.phase })
              }
              if (tick.phase === 'measure') current.ticks.push(tick)
              broadcast({ type: 'tick', suite: suiteId, level: levelId, tick })
            },
          })
          const entry = { suite: suiteId, ...tag, ...result }
          run.results.push(entry)
          broadcast({ type: 'level-done', result: entry })
        }
        // Give the database connections back: on the session pooler the whole pool is shared by
        // every process, so the backend needs them all for the API suite that follows
        if (suiteId === 'db') await disconnectDb()
      }
      run.status = controller.signal.aborted ? 'stopped' : 'completed'
    } catch (error) {
      run.status = 'failed'
      run.error = String(error?.message ?? error)
      broadcast({ type: 'error', message: run.error })
    } finally {
      run.finishedAt = new Date().toISOString()
      const file = `${run.id}-${slug(run.label) || 'run'}.json`
      if (run.results.length) fs.writeFileSync(path.join(RESULTS_DIR, file), JSON.stringify(run, null, 2))
      broadcast({ type: 'done', run, file: run.results.length ? file : null })
      current = null
    }
  })()

  return run
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 10_000) reject(new Error('Body too large'))
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })
  })

const send = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const route = `${req.method} ${url.pathname}`

  try {
    if (route === 'GET /stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(': connected\n\n')
      clients.add(res)
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })
      return
    }

    if (route === 'GET /status') {
      return send(res, 200, {
        environment: environment(),
        api: await probeApi(),
        levels: LEVELS,
        suites: Object.values(SUITES).map(({ id, label, description }) => ({ id, label, description })),
        running: current ? { run: current.run, phase: current.phase, ticks: current.ticks } : null,
      })
    }

    if (route === 'GET /runs') return send(res, 200, listRuns())

    if (req.method === 'GET' && url.pathname.startsWith('/runs/')) {
      const file = decodeURIComponent(url.pathname.slice('/runs/'.length))
      if (!FILE_PATTERN.test(file)) return send(res, 400, { message: 'Bad file name' })
      const full = path.join(RESULTS_DIR, file)
      if (!fs.existsSync(full)) return send(res, 404, { message: 'Run not found' })
      return send(res, 200, JSON.parse(fs.readFileSync(full, 'utf8')))
    }

    if (route === 'POST /runs') {
      if (current) return send(res, 409, { message: 'A run is already in progress' })
      const body = await readBody(req)
      const levels = Array.isArray(body.levels) ? Object.keys(LEVELS).filter((l) => body.levels.includes(l)) : []
      // Pool sweep: the DB suite at each pooler mode × connection limit
      let sweep = null
      if (body.sweep) {
        const limits = [...new Set((body.sweep.limits ?? []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 200).sort((a, b) => a - b)
        const modes = ['session', 'transaction'].filter((m) => (body.sweep.modes ?? []).includes(m))
        if (!limits.length || limits.length > 7 || !modes.length) return send(res, 400, { message: 'A sweep needs 1–7 connection limits (1–200) and at least one pooler' })
        sweep = { limits, modes }
      }
      const suites = sweep ? ['db'] : Array.isArray(body.suites) ? body.suites.filter((s) => s in SUITES) : []
      if (!suites.length || !levels.length) return send(res, 400, { message: 'Pick at least one suite and one level' })
      if (body.confirmNotProduction !== true) return send(res, 400, { message: 'Confirm this is not a production database' })
      if (environment().nodeEnv === 'production') return send(res, 400, { message: 'Backend/.env says NODE_ENV=production. Refusing.' })
      const label = String(body.label ?? '').trim().slice(0, 60)
      return send(res, 202, startRun({ label, suites, levels, sweep }))
    }

    if (route === 'POST /runs/stop') {
      if (!current) return send(res, 409, { message: 'Nothing is running' })
      current.controller.abort()
      return send(res, 202, { message: 'Stopping after the current requests finish' })
    }

    send(res, 404, { message: 'Not found' })
  } catch (error) {
    send(res, 500, { message: String(error?.message ?? error) })
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Performance runner on http://127.0.0.1:${PORT}`)
})

const shutdown = async () => {
  current?.controller.abort()
  await disconnectDb()
  server.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
