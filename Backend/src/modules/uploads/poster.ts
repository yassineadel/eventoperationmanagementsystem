import sharp from 'sharp'

export class UploadsError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export const posterTypes = ['image/jpeg', 'image/png', 'image/webp']
export const EVENT_POSTER_MAX_BYTES = 10 * 1024 * 1024
const MAX_PIXELS = 25_000_000

// Check the container before passing bytes to a decoder. Never trust a filename or MIME alone.
function container(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
}

export async function preparePoster(bytes: unknown, mime: string | false | null) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new UploadsError('Choose a non-empty photo.')
  if (bytes.length > EVENT_POSTER_MAX_BYTES) throw new UploadsError('The photo is larger than 10 MB.', 413)
  const format = container(bytes)
  if (!format || mime !== 'image/' + format) throw new UploadsError('The photo does not match its type.', 415)
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'warning' })
    const meta = await image.metadata()
    if (meta.format !== format || (meta.pages ?? 1) !== 1 || meta.width * meta.height > MAX_PIXELS) {
      throw new UploadsError('Choose a single photo up to 25 megapixels.', 422)
    }
    // Decode, apply orientation, drop embedded metadata and emit a fresh, bounded file.
    return await image.rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 }).toBuffer()
  } catch (error) {
    if (error instanceof UploadsError) throw error
    throw new UploadsError('Choose a readable JPG, PNG or WebP photo up to 25 megapixels.', 422)
  }
}
