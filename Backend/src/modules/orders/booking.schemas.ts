import { z } from 'zod'

const id = z.guid()
export const holdSchema = z.union([
  z.strictObject({ eventId: id, ticketCategoryId: id, quantity: z.number().int().positive() }),
  z.strictObject({ eventId: id, seatIds: z.array(id).min(1) }),
])

export const checkoutSchema = z.strictObject({
  eventId: id,
  idempotencyKey: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_.:-]+$/),
  policyAccepted: z.boolean(),
  attendees: z.array(z.strictObject({
    holdId: id,
    names: z.array(z.string().trim().min(2).max(200).regex(/^[^<>\p{Cc}]+$/u)).min(1),
  })).min(1),
})
