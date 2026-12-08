import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// posterUpload reads the API address from Vite's environment, so it is loaded through Vite
let server
let poster
before(async () => {
  server = await createServer({ cacheDir: 'node_modules/.vite-tests/poster-upload', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' })
  poster = await server.ssrLoadModule('/src/Components/Console/posterUpload.ts')
})
after(() => server?.close())

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const photo = (type = 'image/jpeg', size = 1000) => new File([new Uint8Array(size)], 'poster.jpg', { type })
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const signed = { uploadUrl: 'https://api.cloudinary.com/v1_1/demo/image/upload', fields: { api_key: '123', timestamp: 1700000000, signature: 'abc', folder: 'hafletna/events', allowed_formats: 'jpg,jpeg,png,webp' }, maxBytes: 10 * 1024 * 1024 }

test('a poster is signed by our backend, sent straight to Cloudinary, and stored as an optimised link', async () => {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).endsWith('/api/uploads/event-poster-signature')) return json(200, signed)
    return json(200, { secure_url: 'https://res.cloudinary.com/demo/image/upload/v1700000000/hafletna/events/abc.jpg' })
  }
  const url = await poster.uploadEventPoster(photo())
  assert.equal(url, 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_1600/v1700000000/hafletna/events/abc.jpg')
  assert.equal(calls[0].url, 'http://localhost:3000/api/uploads/event-poster-signature')
  assert.equal(calls[0].init.credentials, 'include', 'the admin login cookie goes with the signature request')
  assert.equal(calls[1].url, signed.uploadUrl)
  assert.equal(calls[1].init.credentials, undefined, 'no cookie is sent to Cloudinary')
  const body = calls[1].init.body
  assert.deepEqual(Object.fromEntries([...body.entries()].filter(([k]) => k !== 'file')), { api_key: '123', timestamp: '1700000000', signature: 'abc', folder: 'hafletna/events', allowed_formats: 'jpg,jpeg,png,webp' })
  assert.ok(body.get('file') instanceof File)
})

test('wrong type or size is refused before anything is sent', async () => {
  let called = false
  globalThis.fetch = async () => { called = true; return json(200, signed) }
  await assert.rejects(poster.uploadEventPoster(photo('application/pdf')), /JPG, PNG or WebP/)
  await assert.rejects(poster.uploadEventPoster(photo('image/png', 11 * 1024 * 1024)), /larger than 10 MB/)
  assert.equal(called, false)
})

test('the admin sees why an upload failed', async () => {
  globalThis.fetch = async () => json(503, { message: 'Photo uploads are not set up on the server. Paste a link to the image instead.' })
  await assert.rejects(poster.uploadEventPoster(photo()), /not set up on the server/)
  globalThis.fetch = async () => json(403, { message: 'You do not have permission to perform this action' })
  await assert.rejects(poster.uploadEventPoster(photo()), /permission/)
  globalThis.fetch = async (url) => String(url).includes('cloudinary') ? json(400, { error: { message: 'Invalid Signature' } }) : json(200, signed)
  await assert.rejects(poster.uploadEventPoster(photo()), /The upload failed \(Invalid Signature\)/)
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(poster.uploadEventPoster(photo()), /Cannot reach the server/)
})

test('links that are not Cloudinary uploads are stored unchanged', () => {
  assert.equal(poster.optimisedPosterUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg')
})
