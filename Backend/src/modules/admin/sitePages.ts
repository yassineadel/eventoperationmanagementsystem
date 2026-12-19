import { z } from 'zod'
import prisma from '../../config/db'
import { AdminError } from './admin.service'

const policy = z.strictObject({ en: z.string().trim().min(1).max(12000), ar: z.string().trim().min(1).max(12000) })
const contact = z.strictObject({
  email: z.union([z.literal(''), z.email().max(254)]),
  whatsapp: z.string().regex(/^(?:[1-9]\d{7,14})?$/),
})

export async function publishPage(slug: string, body: unknown) {
  if (!['terms', 'privacy', 'refunds', 'contact'].includes(slug)) throw new AdminError('Unknown page', 404)
  const result = (slug === 'contact' ? contact : policy).safeParse(body)
  if (!result.success) throw new AdminError(slug === 'contact'
    ? 'Use a valid email and 8–15 international digits for WhatsApp. Either field can be blank.'
    : 'Both translations must contain 1–12,000 characters.')
  const content = result.data
  return prisma.sitePage.upsert({ where: { slug }, create: { slug, content }, update: { content } })
}
