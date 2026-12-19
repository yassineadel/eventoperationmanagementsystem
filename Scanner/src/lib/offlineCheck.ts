// Checking a ticket at the gate with no answer from the server, from the phone's saved guest list.
// The rules match the backend's (rejectReasonFor in gate.service.ts), so the phone decides as the
// server would have, as far as its last download allows.
import type { RejectReason } from '@/api/types';

import { findByCode, getListInfo, getTicketById, type LocalTicket, markUsed, queueScan } from './offlineStore';

export type OfflineDecision =
  | { result: 'ACCEPTED'; offline: true; attendeeName: string; category: string; seat?: string }
  | {
      result: 'REJECTED';
      offline: true;
      reason: RejectReason;
      usedAt?: string;
      // The code is not on the saved list: a ticket sold after the last download, or no ticket at all
      notOnList?: boolean;
      // This phone has no list for the event yet (it was never online while the event was open)
      noList?: boolean;
    };

function decide(ticket: LocalTicket | null, eventCancelled: boolean): OfflineDecision {
  if (!ticket) return { result: 'REJECTED', offline: true, reason: 'INVALID', notOnList: true };
  if (eventCancelled || ticket.status === 'VOID') return { result: 'REJECTED', offline: true, reason: 'EVENT_CANCELLED' };
  if (ticket.status === 'REFUNDED') return { result: 'REJECTED', offline: true, reason: 'REFUNDED' };
  // A guest invitation the organiser withdrew
  if (ticket.status === 'CANCELLED') return { result: 'REJECTED', offline: true, reason: 'INVITATION_CANCELLED' };
  if (ticket.status === 'USED') {
    return { result: 'REJECTED', offline: true, reason: 'ALREADY_USED', ...(ticket.usedAt ? { usedAt: ticket.usedAt } : {}) };
  }
  return {
    result: 'ACCEPTED',
    offline: true,
    attendeeName: ticket.attendeeName,
    category: ticket.category,
    ...(ticket.seat ? { seat: ticket.seat } : {}),
  };
}

export interface OfflineCheckIn {
  staffId: string;
  eventId: string;
  // Reused from the online attempt that got no answer, so the server never counts the guest twice
  clientScanId: string;
  lookup: { method: 'QR'; code: string } | { method: 'MANUAL'; ticketId: string };
}

/**
 * Decide from the saved list, mark the ticket used on this phone if the guest is let in, and queue the
 * scan for upload. Turned-away scans are queued too, so the server keeps a record of every attempt
 * (FR-APP-15), but they never use up the ticket.
 */
export async function checkInOffline({ staffId, eventId, clientScanId, lookup }: OfflineCheckIn): Promise<OfflineDecision> {
  const scannedAt = new Date().toISOString();
  const info = await getListInfo(eventId);
  const ticket = lookup.method === 'QR' ? await findByCode(eventId, lookup.code) : await getTicketById(eventId, lookup.ticketId);

  const decision: OfflineDecision = info
    ? decide(ticket, info.eventStatus === 'CANCELLED')
    : { result: 'REJECTED', offline: true, reason: 'INVALID', notOnList: true, noList: true };

  if (decision.result === 'ACCEPTED' && ticket) await markUsed(eventId, ticket.id, scannedAt);

  await queueScan(staffId, {
    clientScanId,
    eventId,
    scannedAt,
    localResult: decision.result,
    ...(decision.result === 'REJECTED' ? { localReason: decision.reason } : {}),
    ...lookup,
  });
  return decision;
}
