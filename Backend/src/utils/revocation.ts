import redis from '../config/redis'

type Kind = 'web' | 'gate'

export function revokeAccount(kind: Kind, id: string) {
  return redis.set('revoked:' + kind + ':' + id, String(Math.floor(Date.now() / 1000)), 'EX', kind === 'web' ? 604801 : 50401)
}

export async function revoked(kind: Kind, id: string, issuedAt: number) {
  const cutoff = await redis.get('revoked:' + kind + ':' + id)
  return cutoff != null && issuedAt <= Number(cutoff)
}
