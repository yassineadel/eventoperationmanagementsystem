import { API_URL, ApiError, authenticatedFetch } from '../../lib/api'

export const POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp']
// Match the API's input limit.
export const POSTER_MAX_BYTES = 10 * 1024 * 1024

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

  if (!file.size) throw new Error('Choose a non-empty photo.')
  try {
    const res = await authenticatedFetch(`${API_URL}/api/uploads/event-poster`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type }, body: file,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || typeof data?.url !== 'string') {
      throw new ApiError(typeof data?.message === 'string' ? data.message : 'The upload failed. Try again.', res.status)
    }
    return optimisedPosterUrl(data.url)
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new Error('Cannot reach the server. Check that the backend is running.', { cause: error })
  }
}
