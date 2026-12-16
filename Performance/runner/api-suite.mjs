// API suite: what a visitor feels. Calls the running backend over HTTP, reading the whole body.
// Only a local backend is allowed: load testing someone else's server is not ours to do.

import { Agent, request } from 'undici'

export const API_URL = process.env.PERF_API_URL ?? 'http://localhost:3000'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export const assertLocal = (base) => {
  const host = new URL(base).hostname
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to load test ${host}. Only a local backend is allowed.`)
}

// One keep-alive socket per virtual user, like browsers reuse a connection. undici's request is
// several times lighter than fetch, so 1,000 users don't saturate the load generator itself.
const agent = new Agent({ connections: 1_200, pipelining: 1, keepAliveTimeout: 30_000, connect: { timeout: 10_000 } })

// What a browser sends: compressed responses are smaller and faster, just like for real visitors
const HEADERS = { accept: 'application/json', 'accept-encoding': 'gzip, br' }

const get = async (path) => {
  const res = await request(`${API_URL}${path}`, { dispatcher: agent, headers: HEADERS, headersTimeout: 20_000, bodyTimeout: 20_000 })
  await res.body.arrayBuffer() // include download time
  if (res.statusCode >= 400) throw new Error(`HTTP ${res.statusCode} ${path}`)
  return res
}

/** Is the backend up, and is the general rate limiter skipped (PERF_TEST=true)? */
export const probeApi = async () => {
  try {
    assertLocal(API_URL)
    // /health never touches the database, so probing doesn't take a connection from the pool;
    // the general rate limiter still runs on it, so its headers show whether PERF_TEST is on
    const res = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(5_000) })
    await res.arrayBuffer()
    const limited = res.headers.has('ratelimit') || res.headers.has('ratelimit-policy')
    return { url: API_URL, reachable: true, rateLimitActive: limited }
  } catch (error) {
    return { url: API_URL, reachable: false, rateLimitActive: null, error: String(error.message ?? error) }
  }
}

/** Rotates through real listing URLs, so a cache is tested the way visitors actually browse. */
const rotate = (paths) => {
  let i = 0
  return () => get(paths[i++ % paths.length])
}

export const loadApiSuite = async () => {
  assertLocal(API_URL)
  const probe = await probeApi()
  if (!probe.reachable) throw new Error(`Backend is not reachable at ${API_URL}. Start it first (Backend: npm run dev).`)

  const first = await fetch(`${API_URL}/api/events`).then((r) => r.json()).catch(() => null)
  const ids = (first?.events ?? []).map((e) => e.id).slice(0, 3)
  const category = Object.keys(first?.categoryCounts ?? {})[0]

  const warnings = []
  if (probe.rateLimitActive) warnings.push('Rate limiter is ON: set PERF_TEST=true in Backend/.env and restart the backend, or Heavy and Spike will mostly measure HTTP 429.')
  if (!ids.length) warnings.push('No upcoming published event: run npm run seed:events in Backend to test event detail.')

  const listings = ['/api/events', '/api/events?page=2', '/api/events?sort=price-low', ...(category ? [`/api/events?category=${encodeURIComponent(category)}`] : [])]

  const scenarios = [
    { id: 'api.health', label: 'GET /health (no database)', run: () => get('/health') },
    { id: 'api.events', label: 'GET /api/events (4 variants: pages, sort, category)', run: rotate(listings) },
    { id: 'api.events.popular', label: 'GET /api/events?sort=popular', run: () => get('/api/events?sort=popular') },
    ...(ids.length ? [{ id: 'api.eventById', label: `GET /api/events/:id (${ids.length} events)`, run: rotate(ids.map((id) => `/api/events/${id}`)) }] : []),
    { id: 'api.venues', label: 'GET /api/venues', run: () => get('/api/venues') },
  ]
  return { scenarios, warnings }
}
