import { createHash } from 'crypto'
import { gzipSync } from 'zlib'
import type { Request, Response } from 'express'

/**
 * Short-lived memory cache for public, identical-for-everyone reads (listing, event page, venues).
 *
 * Why: the database gives us 15 connections and each query is a round trip to Supabase, so at most
 * a few hundred reads per second can reach it. Visitors in an on-sale all ask for the same pages,
 * so we answer them from memory and let the database refresh each page a few times a minute.
 *
 * - Single flight: 1,000 visitors arriving together for an uncached page share one query.
 * - Stale-while-revalidate: once a page is older than its TTL it is still served instantly while
 *   one background refresh runs, so no visitor waits on the database for a public page.
 * - Ready-to-send bytes: JSON, gzip and ETag are made once per refresh, not once per visitor.
 * - Any admin write clears everything (see app.ts), so edits show at once.
 *
 * Only for data that is the same for every visitor and where a few seconds of age is fine.
 * Holds and checkout always read the live database, so a slightly old "remaining" count can
 * never sell a ticket that isn't there.
 */

type Entry = { body: Buffer; gzip: Buffer | null; etag: string; freshUntil: number; staleUntil: number; ttlMs: number }

const MAX_ENTRIES = 500
// How long past its TTL a page may still be served while it refreshes in the background
const STALE_GRACE_MS = 60_000
// Small bodies aren't worth compressing
const GZIP_MIN_BYTES = 1024

const entries = new Map<string, Entry>()
const inflight = new Map<string, Promise<Entry>>()
// Bumped on every clear, so a refresh that started before an admin edit can't put old data back
let generation = 0

const build = (data: unknown, ttlMs: number): Entry => {
  // These bytes bypass res.json(), so preserve the API's JSON escaping here too.
  const body = Buffer.from(JSON.stringify(data)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026'))
  const now = Date.now()
  return {
    body,
    gzip: body.length >= GZIP_MIN_BYTES ? gzipSync(body, { level: 6 }) : null,
    etag: `W/"${createHash('sha1').update(body).digest('base64url').slice(0, 27)}"`,
    freshUntil: now + ttlMs,
    staleUntil: now + ttlMs + STALE_GRACE_MS,
    ttlMs,
  }
}

const remember = (key: string, entry: Entry) => {
  entries.delete(key) // re-insert so Map order stays oldest-first
  entries.set(key, entry)
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!)
}

const refresh = (key: string, ttlMs: number, load: () => Promise<unknown>) => {
  const running = inflight.get(key)
  if (running) return running
  const startedIn = generation
  const promise = load()
    .then((data) => {
      const entry = build(data, ttlMs)
      if (startedIn === generation) remember(key, entry)
      return entry
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key)
    })
  inflight.set(key, promise)
  return promise
}

const send = (req: Request, res: Response, entry: Entry) => {
  const seconds = Math.max(1, Math.round(entry.ttlMs / 1000))
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('ETag', entry.etag)
  res.vary('Accept-Encoding')
  // Browsers revalidate every time (a cheap 304 thanks to the ETag); a CDN may keep it for the TTL
  res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=30`)

  if (req.headers['if-none-match'] === entry.etag) {
    res.status(304).end()
    return
  }
  const acceptsGzip = entry.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
  const payload = acceptsGzip ? entry.gzip! : entry.body
  if (acceptsGzip) res.setHeader('Content-Encoding', 'gzip')
  res.setHeader('Content-Length', payload.length)
  res.status(200).end(payload)
}

/**
 * Sends `load()`'s result as JSON, from memory when it is fresh enough. Errors from `load` are
 * thrown to the caller and never cached, so a missing event still answers 404 as before.
 */
export const sendCachedJson = async (req: Request, res: Response, key: string, ttlMs: number, load: () => Promise<unknown>) => {
  const hit = entries.get(key)
  const now = Date.now()
  let entry: Entry
  if (hit && now < hit.freshUntil) entry = hit
  else if (hit && now < hit.staleUntil) {
    entry = hit
    refresh(key, ttlMs, load).catch(() => console.error('Public cache refresh failed'))
  } else entry = await refresh(key, ttlMs, load)
  send(req, res, entry)
}

/** Forget every cached page. Called after any successful admin write. */
export const clearPublicCache = () => {
  generation++
  entries.clear()
  inflight.clear()
}
