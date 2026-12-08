/**
 * Event posters are stored on Cloudinary. The admin's browser uploads the photo straight to
 * Cloudinary, so it never passes through our server; this service only signs each upload.
 *
 * A signature is a SHA-1 of the upload's settings (sorted by name, joined with "&") with the API
 * secret appended. Cloudinary rejects an upload whose settings differ from the signed ones, so the
 * browser cannot change the folder or the allowed formats, and the secret stays on the server.
 * A signature is valid for one hour from its timestamp.
 */
import crypto from 'crypto'
import { env } from '../../config/env'

export class UploadsError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

// Every event poster goes in this Cloudinary folder
export const EVENT_POSTER_FOLDER = 'hafletna/events'
// Photos only; Cloudinary refuses other formats when this is signed
export const EVENT_POSTER_FORMATS = 'jpg,jpeg,png,webp'
// Checked in the browser before uploading (the free Cloudinary plan allows up to 10 MB per image)
export const EVENT_POSTER_MAX_BYTES = 10 * 1024 * 1024

export const uploadsConfigured = () => !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET)

/** Cloudinary's signature for these upload settings (excluding file, cloud_name, resource_type and api_key) */
export const signParams = (params: Record<string, string | number>, secret: string) => {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
  return crypto.createHash('sha1').update(serialized + secret).digest('hex')
}

/** Everything the admin's browser needs to upload one event poster to Cloudinary */
export const signEventPosterUpload = () => {
  if (!uploadsConfigured()) {
    throw new UploadsError('Photo uploads are not set up on the server. Paste a link to the image instead.', 503)
  }
  const params = { allowed_formats: EVENT_POSTER_FORMATS, folder: EVENT_POSTER_FOLDER, timestamp: Math.floor(Date.now() / 1000) }
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    fields: { ...params, api_key: env.CLOUDINARY_API_KEY!, signature: signParams(params, env.CLOUDINARY_API_SECRET!) },
    maxBytes: EVENT_POSTER_MAX_BYTES,
  }
}
