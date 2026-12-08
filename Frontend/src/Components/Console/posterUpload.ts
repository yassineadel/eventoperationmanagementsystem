// Event posters are stored on Cloudinary. The browser uploads the photo straight to Cloudinary
// with a short-lived signature from our backend (POST /api/uploads/event-poster-signature, admins
// only), so the photo never passes through our server and the Cloudinary secret stays there.
import { API_URL, ApiError } from '../../lib/api'

export const POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp']
// The free Cloudinary plan accepts images up to 10 MB
export const POSTER_MAX_BYTES = 10 * 1024 * 1024

type SignedUpload = { uploadUrl: string; fields: Record<string, string | number>; maxBytes: number }

/**
 * The link the website stores: Cloudinary picks the best format for each browser (f_auto), a good
 * quality level (q_auto) and never sends more than 1600 px wide, so pages stay fast.
 */
export const optimisedPosterUrl = (secureUrl: string) =>
  secureUrl.includes('/image/upload/') ? secureUrl.replace('/image/upload/', '/image/upload/f_auto,q_auto,c_limit,w_1600/') : secureUrl

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

/** Uploads one poster photo and returns its Cloudinary link. Throws an Error with a message for the admin. */
export async function uploadEventPoster(file: File): Promise<string> {
  if (!POSTER_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.')
  if (file.size > POSTER_MAX_BYTES) throw new Error(`The photo is larger than ${megabytes(POSTER_MAX_BYTES)}. Choose a smaller one.`)

  let signed: SignedUpload
  try {
    const res = await fetch(`${API_URL}/api/uploads/event-poster-signature`, { method: 'POST', credentials: 'include' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new ApiError(typeof data?.message === 'string' ? data.message : 'Could not start the upload', res.status)
    signed = data as SignedUpload
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new Error('Cannot reach the server. Check that the backend is running.', { cause: error })
  }
  if (file.size > signed.maxBytes) throw new Error(`The photo is larger than ${megabytes(signed.maxBytes)}. Choose a smaller one.`)

  const form = new FormData()
  for (const [key, value] of Object.entries(signed.fields)) form.append(key, String(value))
  form.append('file', file)
  let res: Response
  try {
    res = await fetch(signed.uploadUrl, { method: 'POST', body: form })
  } catch (error) {
    throw new Error('Cannot reach Cloudinary. Check your internet connection and try again.', { cause: error })
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data?.secure_url !== 'string') {
    const reason = typeof data?.error?.message === 'string' ? ` (${data.error.message})` : ''
    throw new Error(`The upload failed${reason}. Try again.`)
  }
  return optimisedPosterUrl(data.secure_url)
}
