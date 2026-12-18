// Small fetch wrapper for the Hafletna API.
// Cookies carry the session (httpOnly JWT set by the backend), so every call sends credentials.

export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, '')

export type FieldError = { field: string; message: string }

export class ApiError extends Error {
  status: number
  fieldErrors: FieldError[]

  constructor(message: string, status: number, fieldErrors: FieldError[] = []) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }

  // status 0 means the request never reached the server
  get isNetwork() {
    return this.status === 0
  }
}

let pendingFactor: Promise<void> | undefined

async function challenge() {
  const code = window.prompt('Enter the six-digit code from your authenticator app.')
  if (!code || !/^\d{6}$/.test(code.trim())) throw new ApiError('Verification cancelled.', 403)
  const response = await fetch(API_URL + '/api/auth/verify-factor', {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim() }),
  })
  if (!response.ok) throw new ApiError('Verification failed. Try a new code or contact your administrator.', response.status)
}

export async function authenticatedFetch(url: string, init: RequestInit) {
  const res = await fetch(url, init)
  if (res.status !== 403 || (await res.clone().json().catch(() => null))?.code !== 'MFA_REQUIRED') return res
  pendingFactor ??= challenge().finally(() => { pendingFactor = undefined })
  await pendingFactor
  // The first login already issued a restricted session cookie.
  if (url === API_URL + '/api/auth/login') return fetch(API_URL + '/api/auth/me', { credentials: 'include' })
  return fetch(url, init)
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await authenticatedFetch(`${API_URL}${path}`, { credentials: 'include', ...init })
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('Network error', 0)
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message = typeof data?.message === 'string' ? data.message : 'Request failed'
    const fieldErrors = Array.isArray(data?.errors) ? (data.errors as FieldError[]) : []
    throw new ApiError(message, res.status, fieldErrors)
  }
  return data as T
}

export function postJson<T>(path: string, body: unknown, init: Pick<RequestInit, 'signal'> = {}) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...init,
  })
}

export function patchJson<T>(path: string, body: unknown, init: Pick<RequestInit, 'signal'> = {}) {
  return request<T>(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...init })
}

export function deleteJson<T>(path: string, init: Pick<RequestInit, 'signal'> = {}) {
  return request<T>(path, { method: 'DELETE', ...init })
}

export function getJson<T>(path: string, init: Pick<RequestInit, 'signal'> = {}) {
  return request<T>(path, { method: 'GET', ...init })
}
