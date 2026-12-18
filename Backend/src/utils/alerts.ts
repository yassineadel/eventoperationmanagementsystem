// Optional operator endpoint is injected by the deployment environment.

type Signal = 'dependency_unavailable' | 'payment_reconciliation_failed' | 'gate_error' | 'payment_error' |
  'email_delivery_failed' | 'security_notification_failed' | 'redis_error' | 'email_worker_error'
const lastSent = new Map<Signal, number>()

// Never forward request data, provider responses or exceptions.
export function alertOps(event: Signal) {
  const now = Date.now()
  if (now - (lastSent.get(event) ?? 0) < 60_000) return
  lastSent.set(event, now)
  const body = JSON.stringify({ service: 'hafletna', event, time: new Date(now).toISOString() })
  console.error(body)
  const endpoint = process.env.ALERT_WEBHOOK
  if (!endpoint?.startsWith('https://')) return
  void fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
    headers: { 'Content-Type': 'application/json' }, body,
  }).then(response => {
    if (!response.ok) throw new Error()
  }).catch(() => console.error('alert_delivery_failed'))
}
