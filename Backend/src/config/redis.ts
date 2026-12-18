import { alertOps } from '../utils/alerts'
import Redis from 'ioredis'
import { env } from './env'

const redis = new Redis(env.REDIS_URL)

redis.on('connect', () => {
  console.log('Redis connected!')
})

redis.on('error', () => {
  alertOps('redis_error')
})

export default redis