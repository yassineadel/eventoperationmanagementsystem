// DB suite: calls the Backend's real service functions, so it measures exactly the queries the
// website runs, with the same Prisma client, connection pool and .env as the API.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const BACKEND_DIR = path.resolve(here, '..', '..', 'Backend')
const backendRequire = createRequire(path.join(BACKEND_DIR, 'package.json'))

/** Reads Backend/.env without loading any Backend code. */
export const readBackendEnv = () => {
  const file = path.join(BACKEND_DIR, '.env')
  if (!fs.existsSync(file)) return {}
  return backendRequire('dotenv').parse(fs.readFileSync(file))
}

/**
 * Which Supabase pooler a URL uses. Session (port 5432 on *.pooler.supabase.com) gives each client a
 * real Postgres connection; Transaction (port 6543) shares connections between clients per transaction.
 */
export const poolerMode = (url) => {
  try {
    const u = new URL(url)
    if (u.port === '6543') return 'transaction'
    if (u.hostname.includes('pooler.')) return 'session'
    return 'direct'
  } catch {
    return 'unknown'
  }
}

/**
 * The same database URL with a different pool: `limit` sets Prisma's connection_limit and `mode`
 * switches between Supabase's session and transaction poolers. Every other parameter is kept.
 */
export const withPool = (url, { limit, mode } = {}) => {
  const u = new URL(url)
  if (mode === 'transaction') {
    u.port = '6543'
    u.searchParams.set('pgbouncer', 'true') // the transaction pooler can't keep prepared statements
  } else if (mode === 'session') {
    u.port = '5432'
    u.searchParams.delete('pgbouncer')
  }
  if (limit != null) u.searchParams.set('connection_limit', String(limit))
  return u.toString()
}

/** "aws-0-eu-west-1.pooler.supabase.com" -> "***.eu-west-1.pooler.supabase.com"; never the password. */
export const describeDatabase = (env) => {
  try {
    const url = new URL(env.DATABASE_URL)
    const parts = url.hostname.split('.')
    return {
      host: ['***', ...parts.slice(1)].join('.') || '***',
      port: url.port || '5432',
      local: ['localhost', '127.0.0.1', '::1'].includes(url.hostname),
      connectionLimit: url.searchParams.get('connection_limit'),
      pgbouncer: url.searchParams.get('pgbouncer') === 'true',
      mode: poolerMode(env.DATABASE_URL),
    }
  } catch {
    return { host: 'not configured', port: null, local: false, connectionLimit: null, pgbouncer: false, mode: 'unknown' }
  }
}

let loaded = null
let tsNodeReady = false

/** Forget the Backend modules so the next require builds them on a new Prisma client. */
const unloadBackend = async () => {
  if (!loaded) return
  await loaded.disconnect().catch(() => {})
  const srcDir = path.join(BACKEND_DIR, 'src')
  for (const key of Object.keys(backendRequire.cache)) if (key.startsWith(srcDir)) delete backendRequire.cache[key]
  delete globalThis.prisma
  loaded = null
}

/**
 * Loads the Backend services (ts-node compiles them on first use, a few seconds). With `pool`, they
 * run on a Prisma client built for that pooler and connection limit instead of the .env default.
 * Backend/src/config/db.ts reuses globalThis.prisma outside production, which is what makes this work.
 */
export const loadDbSuite = async (pool = {}) => {
  const key = `${pool.mode ?? 'env'}:${pool.limit ?? 'env'}`
  if (loaded?.key === key) return loaded
  await unloadBackend()

  const env = readBackendEnv()
  if (!env.DATABASE_URL) throw new Error('Backend/.env has no DATABASE_URL')
  if ((env.NODE_ENV ?? process.env.NODE_ENV) === 'production') {
    throw new Error('Refusing to load test a production configuration (NODE_ENV=production)')
  }
  for (const [name, value] of Object.entries(env)) if (process.env[name] === undefined) process.env[name] = value

  if (!tsNodeReady) {
    backendRequire('ts-node').register({ project: path.join(BACKEND_DIR, 'tsconfig.json'), transpileOnly: true })
    tsNodeReady = true
  }
  if (pool.mode || pool.limit) {
    const { PrismaClient } = backendRequire('@prisma/client')
    globalThis.prisma = new PrismaClient({ datasourceUrl: withPool(env.DATABASE_URL, pool) })
  }
  const prisma = backendRequire('./src/config/db').default
  const events = backendRequire('./src/modules/events/events.service')
  const venues = backendRequire('./src/modules/venues/venues.service')

  await prisma.$queryRawUnsafe('SELECT 1')
  const sample = await prisma.event.findFirst({
    where: { status: 'PUBLISHED', startAt: { gte: new Date() } },
    orderBy: { startAt: 'asc' },
    select: { id: true },
  })

  const scenarios = [
    { id: 'db.ping', label: 'Round trip only (SELECT 1)', run: () => prisma.$queryRawUnsafe('SELECT 1') },
    { id: 'db.listEvents', label: 'Event listing, soonest first', run: () => events.listEvents({}) },
    { id: 'db.listEvents.popular', label: 'Event listing, most popular', run: () => events.listEvents({ sort: 'popular' }) },
    ...(sample ? [{ id: 'db.eventById', label: 'One event with venue and tickets', run: () => events.getEventById(sample.id) }] : []),
    { id: 'db.venues', label: 'All venues', run: () => venues.getAllVenues() },
  ]

  loaded = { key, scenarios, disconnect: () => prisma.$disconnect(), warnings: sample ? [] : ['No upcoming published event: run npm run seed:events in Backend to test event detail.'] }
  return loaded
}

export const disconnectDb = () => unloadBackend()
