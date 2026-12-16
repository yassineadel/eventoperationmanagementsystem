import { randomBytes } from 'node:crypto'
import type { RequestHandler, Response } from 'express'

// Bind a Google sign-in callback to the browser which started the flow.
export function googleState(secure: boolean) {
  const name = secure ? '__Host-google-state' : 'google-state'
  const options = { secure, httpOnly: true, sameSite: 'lax' as const, path: '/' }
  function issue(res: Response) {
    const state = randomBytes(32).toString('hex')
    res.cookie(name, state, { ...options, maxAge: 10 * 60 * 1000 })
    return state
  }
  const verify: RequestHandler = (req, res, next) => {
    const state = req.query.state
    if (typeof state !== 'string' || !/^[a-f0-9]{64}$/.test(state) || state !== req.cookies?.[name]) {
      res.status(403).json({ message: 'Sign-in session expired. Start Google sign-in again.' })
      return
    }
    res.clearCookie(name, options)
    next()
  }
  return { issue, verify }
}
