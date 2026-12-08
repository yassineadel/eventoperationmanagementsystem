import { Request, Response } from 'express'
import { signEventPosterUpload, UploadsError } from './uploads.service'

/** POST /api/uploads/event-poster-signature (administrators): a signed Cloudinary upload for one poster */
export const eventPosterSignature = (_req: Request, res: Response) => {
  try {
    res.json(signEventPosterUpload())
  } catch (error) {
    if (error instanceof UploadsError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    console.error('[uploads] could not sign an upload:', error instanceof Error ? error.message : error)
    res.status(500).json({ message: 'Something went wrong' })
  }
}
