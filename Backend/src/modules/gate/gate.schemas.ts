import { z } from 'zod'

// Request shapes for the gate app's offline features. Sizes match the scan_records columns.
const id = z.guid()
const clientScanId = z.string().trim().min(1).max(100)
const rejectReason = z.enum(['INVALID', 'ALREADY_USED', 'REFUNDED', 'TRANSFERRED_AWAY', 'WRONG_EVENT', 'EVENT_CANCELLED'])

// The most scans one upload may carry. A phone with more sends several batches.
export const MAX_SYNC_BATCH = 200

// Fields every queued scan has, whichever way the ticket was found
const offlineScanBase = {
  clientScanId,
  eventId: id,
  scannedAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  localResult: z.enum(['ACCEPTED', 'REJECTED']),
  localReason: rejectReason.optional(),
}

// POST /api/gate/scans/sync
export const offlineSyncSchema = z.strictObject({
  scans: z
    .array(
      z.discriminatedUnion('method', [
        z.strictObject({ ...offlineScanBase, method: z.literal('QR'), code: z.string().trim().min(1).max(512) }),
        z.strictObject({ ...offlineScanBase, method: z.literal('MANUAL'), ticketId: id }),
      ]),
    )
    .min(1)
    .max(MAX_SYNC_BATCH)
    // One id per scan: a batch that repeats one would be answered twice
    .refine((scans) => new Set(scans.map((s) => s.clientScanId)).size === scans.length, 'Each clientScanId must appear once'),
})

// POST /api/gate/admit: admit a guest picked from the guest list (FR-APP-23, FR-APP-25)
export const manualAdmitSchema = z.strictObject({ clientScanId, eventId: id, ticketId: id })

// GET /api/gate/events/:eventId/manifest?since=
export const manifestQuerySchema = z.object({
  since: z.iso.datetime({ offset: true }).transform((value) => new Date(value)).optional(),
})
