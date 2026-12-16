import type { LevelId, Run, RunSummary, Status, StreamEvent, SuiteId, Sweep } from './types'

const BASE = '/runner'

export type StartOptions = { label: string; suites: SuiteId[]; levels: LevelId[]; confirmNotProduction: boolean; sweep?: Sweep }

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message ?? `Runner answered ${res.status}`)
  return body as T
}

export const runner = {
  status: () => request<Status>('/status'),
  runs: () => request<RunSummary[]>('/runs'),
  run: (file: string) => request<Run>(`/runs/${encodeURIComponent(file)}`),
  start: (body: StartOptions) =>
    request<Run>('/runs', { method: 'POST', body: JSON.stringify(body) }),
  stop: () => request<{ message: string }>('/runs/stop', { method: 'POST' }),
  /** Live events. Returns a function that closes the stream. */
  subscribe: (onEvent: (event: StreamEvent) => void, onConnection: (connected: boolean) => void) => {
    const source = new EventSource(`${BASE}/stream`)
    source.onopen = () => onConnection(true)
    source.onerror = () => onConnection(false)
    source.onmessage = (message) => onEvent(JSON.parse(message.data) as StreamEvent)
    return () => source.close()
  },
}
