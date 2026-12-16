import { UploadsError } from './poster'
import crypto from 'crypto'
import { env } from '../../config/env'

// Every event poster goes in this Cloudinary folder
export const EVENT_POSTER_FOLDER = 'hafletna/events'
// Photos only; Cloudinary refuses other formats when this is signed
export const EVENT_POSTER_FORMATS = 'jpg,jpeg,png,webp'
export const uploadsConfigured = () => !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)

/** Cloudinary's signature for these upload settings (excluding file, cloud_name, resource_type and api_key) */
export const signParams = (params: Record<string, string | number>, secret: string) => {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
  return crypto.createHash('sha1').update(serialized + secret).digest('hex')
}

// The signing fields stay on the server. Only the resulting URL goes to the browser.
export const signEventPosterUpload = () => {
  if (!uploadsConfigured()) {
    throw new UploadsError('Photo uploads are not set up on the server. Paste a link to the image instead.', 503)
  }
  const params = { allowed_formats: EVENT_POSTER_FORMATS, folder: EVENT_POSTER_FOLDER, timestamp: Math.floor(Date.now() / 1000) }
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    fields: { ...params, api_key: env.CLOUDINARY_API_KEY!, signature: signParams(params, env.CLOUDINARY_API_SECRET!) },
  }
}

export async function storePoster(bytes: Buffer) {
  const { uploadUrl, fields } = signEventPosterUpload()
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.set(key, String(value))
  body.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/webp' }), 'poster.webp')
  try {
    const response = await fetch(uploadUrl, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(25_000),
    })
    if (response.ok) {
      const result = await response.json() as { secure_url?: unknown }
      if (typeof result.secure_url === 'string') {
        const url = new URL(result.secure_url)
        if (url.origin === 'https://res.cloudinary.com' && !url.username && !url.password &&
            url.pathname.startsWith('/' + env.CLOUDINARY_CLOUD_NAME + '/image/upload/')) return url.href
      }
    }
  } catch {
    // Storage failures must not expose provider errors or credentials.
  }
  throw new UploadsError('Photo storage is unavailable. Please retry later.', 502)
}
