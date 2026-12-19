import { z } from 'zod'

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MFA_SECRETS: z.string().default('{}').transform((raw, ctx) => {
    try {
      const entries = z.record(z.uuid(), z.string().regex(/^[A-Z2-7]{32}$/)).parse(JSON.parse(raw))
      if (new Set(Object.values(entries)).size === Object.keys(entries).length) return entries
    } catch { /* report configuration errors without exposing credentials */ }
    ctx.addIssue({ code: 'custom', message: 'Expected unique Base32 authenticator secrets by account UUID' })
    return z.NEVER
  }),
  // The two super admins, by website email, comma separated. They have every console section and, with
  // a linked app account, every scanner app ability. Kept in settings so no one can be locked out.
  SUPER_ADMIN_EMAILS: z.string().default('').transform((raw) =>
    new Set(raw.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))),
  ALERT_WEBHOOK: z.url().startsWith('https://').optional(),
  AI_MOOD_ANALYTICS: z.enum(['true','false']).default('false'),
  AI_PRIVATE_RECORDS: z.enum(['true','false']).default('false'),
  ENABLE_AI: z.enum(['true','false']).optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  // Proxies in front of the API, so rate limits see each visitor's own IP: 1 behind Render alone,
  // 2 when the website also passes /api through Vercel (see DEPLOYMENT.md)
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  FRONTEND_URL: z.url().default('http://localhost:5173'),
  // App connection. See .env.example for Supabase session pool sizing.
  DATABASE_URL: z.url(),
  // Not used by the app itself; the Prisma CLI uses it for migrations (directUrl in schema.prisma).
  // Checked here so a missing value gives a clear message at start-up.
  DIRECT_URL: z.url(),
  REDIS_URL: z.url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  // The mail login: an email address for Gmail, an API key for services such as Mailjet
  MAIL_USER: z.string().trim().min(1),
  MAIL_PASS: z.string().min(1),
  // The address guests see, when it differs from the login. Required when the
  // login is not an email address. Empty: MAIL_USER is used.
  MAIL_FROM: z.string().optional().transform((v) => v?.trim() || undefined).pipe(z.email().optional()),
  // Optional SMTP relay, including a local development inbox. Gmail remains the default.
  MAIL_HOST: z.string().min(1).optional(),
  MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  MAIL_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  MAIL_AUTH: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_CALLBACK_URL: z.url(),
  // Payments (FR-PAY-01): the local simulator unless Stripe keys are configured
  PAYMENT_PROVIDER: z.enum(['simulator', 'stripe']).default('simulator'),
  STRIPE_SECRET_KEY: z.string().startsWith('sk_').optional(),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
  // public key the website uses to show Stripe's card form; safe to share
  STRIPE_PUBLISHABLE_KEY: z.string().startsWith('pk_').optional(),
  // Chatbot (Google Gemini). Optional: without a key the backend still starts and the
  // assistant reports itself unavailable, so teammates who don't work on it need no key.
  // The API validates and re-encodes posters before sending them to Cloudinary.
  // Empty credentials disable uploads. Admins can still paste a link.
  CLOUDINARY_CLOUD_NAME: z.string().optional().transform((v) => v?.trim() || undefined),
  CLOUDINARY_API_KEY: z.string().optional().transform((v) => v?.trim() || undefined),
  CLOUDINARY_API_SECRET: z.string().optional().transform((v) => v?.trim() || undefined),
  // an empty GEMINI_API_KEY= line (as in .env.example) counts as no key
  GEMINI_API_KEY: z.string().optional().transform((key) => key?.trim() || undefined),
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-3.8-flash'),
  // Tried in order when the chat model is overloaded or rate-limited (free-tier 503 / 429)
  GEMINI_CHAT_FALLBACK_MODELS: z
    .string()
    .default('gemini-3.6-flash,gemini-3.5-flash-lite')
    .transform((list) => list.split(',').map((model) => model.trim()).filter(Boolean)),
  GEMINI_EMBEDDING_MODEL: z.string().min(1).default('gemini-embedding-2'),
  // Voice chat (Gemini Live). Google retires Live models often: on 17 Nov 2026 the older ones were
  // switched off and gemini-3.8-live replaced them. Change it here when Google names a successor.
  GEMINI_LIVE_MODEL: z.string().min(1).default('gemini-3.8-live'),
  // Performance lab (Performance/): skips the general rate limiter so 100+ virtual users measure the
  // database, not 429s. Ignored in production (see rateLimit.middleware.ts).
  // Only the exact word "true" turns it on; unset or empty lines count as off.
  PERF_TEST: z.string().optional().transform((value) => value?.trim() === 'true'),
  // Gate app: only events created on or after this moment reach the scanner app (events list, guest-list
  // download, scanning and sync). Events already on the website before the app shipped stay out of it.
  // ISO date with offset, e.g. 2026-12-17T00:00:00+02:00. Unset or empty: no cutoff.
  GATE_EVENTS_FROM: z
    .string()
    .optional()
    .transform((value) => value?.trim() || undefined)
    .pipe(z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional()),
}).superRefine((settings, ctx) => {
  if (settings.NODE_ENV !== 'production') return
  if (settings.PAYMENT_PROVIDER !== 'stripe' || !settings.STRIPE_PUBLISHABLE_KEY ||
      !['test','live'].some(mode => settings.STRIPE_SECRET_KEY?.startsWith('sk_' + mode + '_') &&
        settings.STRIPE_PUBLISHABLE_KEY?.startsWith('pk_' + mode + '_'))) {
    ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'Production requires Stripe with matching key modes' })
  }
  if (!settings.REDIS_URL.startsWith('rediss://')) ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'TLS required' })
  for (const key of ['DATABASE_URL','DIRECT_URL'] as const) {
    const url = URL.parse(settings[key])
    if (!url || !['postgresql:', 'postgres:'].includes(url.protocol) || url.searchParams.get('sslmode') !== 'require' ||
        url.searchParams.get('sslaccept') !== 'strict') {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Require sslmode=require and sslaccept=strict' })
    }
  }
  for (const key of ['FRONTEND_URL', 'GOOGLE_CALLBACK_URL'] as const) {
    if (!settings[key].startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Production requires HTTPS' })
    }
  }
}).refine(
  (e) => e.PAYMENT_PROVIDER !== 'stripe' || (e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET),
  { message: 'PAYMENT_PROVIDER=stripe needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET', path: ['PAYMENT_PROVIDER'] },
).refine(
  (e) => e.MAIL_FROM || z.email().safeParse(e.MAIL_USER).success,
  { message: 'Set MAIL_FROM to the sender address when MAIL_USER is not an email address', path: ['MAIL_FROM'] },
)
