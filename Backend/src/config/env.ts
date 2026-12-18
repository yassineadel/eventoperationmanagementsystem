import 'dotenv/config'
import { envSchema } from './env.schema'

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  console.error('Invalid environment configuration:')
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`)
  }
  process.exit(1)
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.ENABLE_AI !== 'true') parsed.data.GEMINI_API_KEY = undefined
export const env = Object.freeze(parsed.data)
