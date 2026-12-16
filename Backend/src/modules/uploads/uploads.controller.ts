import { Request, Response } from 'express'
import { preparePoster, posterTypes, UploadsError } from './poster'
import { storePoster } from './uploads.service'

// Bound memory used by native decoders even when multiple admins are uploading.
let processing = 0
export const eventPoster = async (req: Request, res: Response) => {
  if (processing >= 2) {
    res.status(429).json({ message: 'Poster processing is busy. Try again shortly.' })
    return
  }
  processing++
  try {
    const bytes = await preparePoster(req.body, req.is(posterTypes))
    const url = await storePoster(bytes)
    res.status(201).json({ url })
  } catch (error) {
    if (!(error instanceof UploadsError)) throw error
    res.locals.rejectReason = error.status >= 500 ? 'storage_unavailable' : 'invalid_image'
    res.status(error.status).json({ message: error.message })
  } finally {
    processing--
  }
}
