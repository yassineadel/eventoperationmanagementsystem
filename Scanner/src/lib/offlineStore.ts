// The phone's own copy of each event's guest list, and the queue of scans waiting to be uploaded.
// Kept in SQLite so it survives restarts: the gate keeps working when the server or internet is down.
// No QR codes are stored for the guest list, only their SHA-256 hashes (NFR-13).
import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';

import type { GateEvent, Manifest, ManifestTicket, OfflineScan, RejectReason, TicketStatus } from '@/api/types';

export interface LocalTicket {
  id: string;
  attendeeName: string;
  category: string;
  seat?: string;
  status: TicketStatus;
  usedAt: string | null;
}

// What the phone knows about one event's list
export interface ListInfo {
  generatedAt: string; // the server time of the last download, sent back as `since`
  eventStatus: Manifest['eventStatus'];
  syncedAt: string; // when this phone last refreshed it
}

type TicketRow = {
  id: string;
  attendee_name: string;
  category: string;
  seat: string | null;
  status: TicketStatus;
  used_at: string | null;
};

type OutboxRow = {
  client_scan_id: string;
  event_id: string;
  method: 'QR' | 'MANUAL';
  code: string | null;
  ticket_id: string | null;
  scanned_at: string;
  local_result: 'ACCEPTED' | 'REJECTED';
  local_reason: RejectReason | null;
};

const SCHEMA_VERSION = 1;

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

// One connection for the whole app, opened and migrated on first use
function db(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const conn = await SQLite.openDatabaseAsync('hafletna-gate.db');
    await conn.execAsync('PRAGMA journal_mode = WAL');
    const row = await conn.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
      await conn.execAsync(`
        CREATE TABLE IF NOT EXISTS tickets (
          event_id TEXT NOT NULL,
          id TEXT NOT NULL,
          qr_hash TEXT NOT NULL,
          attendee_name TEXT NOT NULL,
          category TEXT NOT NULL,
          seat TEXT,
          status TEXT NOT NULL,
          used_at TEXT,
          PRIMARY KEY (event_id, id)
        );
        CREATE INDEX IF NOT EXISTS tickets_by_hash ON tickets (event_id, qr_hash);
        CREATE TABLE IF NOT EXISTS outbox (
          client_scan_id TEXT PRIMARY KEY NOT NULL,
          staff_id TEXT NOT NULL,
          event_id TEXT NOT NULL,
          method TEXT NOT NULL,
          code TEXT,
          ticket_id TEXT,
          scanned_at TEXT NOT NULL,
          local_result TEXT NOT NULL,
          local_reason TEXT
        );
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        PRAGMA user_version = ${SCHEMA_VERSION};
      `);
    }
    return conn;
  })();
  return opening;
}

/** The hash the server sends for each ticket: lowercase hex SHA-256 of the QR code. */
export async function hashCode(code: string): Promise<string> {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, code);
  return digest.toLowerCase();
}

const toTicket = (r: TicketRow): LocalTicket => ({
  id: r.id,
  attendeeName: r.attendee_name,
  category: r.category,
  ...(r.seat ? { seat: r.seat } : {}),
  status: r.status,
  usedAt: r.used_at,
});

// ─── Small saved values ────────────────────────────────────────────────────

async function getMeta<T>(key: string): Promise<T | null> {
  const row = await (await db()).getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row ? (JSON.parse(row.value) as T) : null;
}

async function setMeta(key: string, value: unknown) {
  await (await db()).runAsync('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

/** The events list from the last time the server answered, so it can still be shown offline. */
export const getSavedEvents = () => getMeta<GateEvent[]>('events');
export const saveEvents = (events: GateEvent[]) => setMeta('events', events);

/** The event being scanned, so after a restart the app reopens straight to it. */
export const getSavedEvent = () => getMeta<GateEvent>('selectedEvent');
export async function saveSelectedEvent(event: GateEvent | null) {
  if (event) await setMeta('selectedEvent', event);
  else await (await db()).runAsync("DELETE FROM meta WHERE key = 'selectedEvent'");
}

export const getListInfo = (eventId: string) => getMeta<ListInfo>(`list:${eventId}`);

// ─── Guest list ────────────────────────────────────────────────────────────

/**
 * Save a download. A full list replaces what the phone had; a refresh only updates the changed tickets.
 * A ticket this phone admitted offline stays USED even if the server hasn't heard about it yet.
 */
export async function saveManifest(manifest: Manifest) {
  const conn = await db();
  // Not the exclusive kind: that one uses a second connection, and a scan saved at the same moment
  // would fail with "database is locked". Here a scan saved meanwhile simply joins the transaction.
  await conn.withTransactionAsync(async () => {
    if (manifest.full) await conn.runAsync('DELETE FROM tickets WHERE event_id = ?', manifest.eventId);
    const upsert = await conn.prepareAsync(`
      INSERT INTO tickets (event_id, id, qr_hash, attendee_name, category, seat, status, used_at)
      VALUES ($event, $id, $hash, $name, $category, $seat, $status, $usedAt)
      ON CONFLICT (event_id, id) DO UPDATE SET
        qr_hash = excluded.qr_hash,
        attendee_name = excluded.attendee_name,
        category = excluded.category,
        seat = excluded.seat,
        status = CASE WHEN tickets.status = 'USED' AND excluded.status = 'VALID' THEN 'USED' ELSE excluded.status END,
        used_at = COALESCE(excluded.used_at, tickets.used_at)
    `);
    try {
      for (const t of manifest.tickets) await upsert.executeAsync(ticketParams(manifest.eventId, t));
    } finally {
      await upsert.finalizeAsync();
    }
  });
  // A full download replaced the list, so a ticket admitted offline and not yet uploaded must be put back as used
  if (manifest.full) await reapplyQueuedAdmissions(manifest.eventId);
  await setMeta(`list:${manifest.eventId}`, {
    generatedAt: manifest.generatedAt,
    eventStatus: manifest.eventStatus,
    syncedAt: new Date().toISOString(),
  } satisfies ListInfo);
}

const ticketParams = (eventId: string, t: ManifestTicket) => ({
  $event: eventId,
  $id: t.id,
  $hash: t.qrHash.toLowerCase(),
  $name: t.attendeeName,
  $category: t.category,
  $seat: t.seat ?? null,
  $status: t.status,
  $usedAt: t.usedAt,
});

async function reapplyQueuedAdmissions(eventId: string) {
  const conn = await db();
  const queued = await conn.getAllAsync<OutboxRow>(
    "SELECT * FROM outbox WHERE event_id = ? AND local_result = 'ACCEPTED'",
    eventId,
  );
  for (const s of queued) {
    const ticket = s.method === 'MANUAL' ? await getTicketById(eventId, s.ticket_id!) : await findByCode(eventId, s.code!);
    if (ticket && ticket.status === 'VALID') await markUsed(eventId, ticket.id, s.scanned_at);
  }
}

/** The ticket a scanned QR code belongs to, from the saved list. */
export async function findByCode(eventId: string, code: string): Promise<LocalTicket | null> {
  const hash = await hashCode(code);
  const row = await (await db()).getFirstAsync<TicketRow>(
    'SELECT * FROM tickets WHERE event_id = ? AND qr_hash = ?',
    eventId,
    hash,
  );
  return row ? toTicket(row) : null;
}

export async function getTicketById(eventId: string, ticketId: string): Promise<LocalTicket | null> {
  const row = await (await db()).getFirstAsync<TicketRow>('SELECT * FROM tickets WHERE event_id = ? AND id = ?', eventId, ticketId);
  return row ? toTicket(row) : null;
}

/** Guests who may come in or are already in (refunded and voided tickets are left out), by name. */
export async function listGuests(eventId: string): Promise<LocalTicket[]> {
  const rows = await (await db()).getAllAsync<TicketRow>(
    "SELECT * FROM tickets WHERE event_id = ? AND status IN ('VALID', 'USED') ORDER BY attendee_name COLLATE NOCASE",
    eventId,
  );
  return rows.map(toTicket);
}

export async function countTickets(eventId: string): Promise<number> {
  const row = await (await db()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM tickets WHERE event_id = ?', eventId);
  return row?.n ?? 0;
}

/** Mark a ticket used on this phone, so scanning it again here is refused at once. */
export async function markUsed(eventId: string, ticketId: string, at: string) {
  await (await db()).runAsync(
    "UPDATE tickets SET status = 'USED', used_at = ? WHERE event_id = ? AND id = ? AND status = 'VALID'",
    at,
    eventId,
    ticketId,
  );
}

/** After an online admission by QR, mark the ticket used on this phone too. */
export async function markUsedByCode(eventId: string, code: string, at: string) {
  const ticket = await findByCode(eventId, code);
  if (ticket) await markUsed(eventId, ticket.id, at);
}

// ─── Upload queue ──────────────────────────────────────────────────────────

export async function queueScan(staffId: string, scan: OfflineScan) {
  await (await db()).runAsync(
    `INSERT OR IGNORE INTO outbox
       (client_scan_id, staff_id, event_id, method, code, ticket_id, scanned_at, local_result, local_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    scan.clientScanId,
    staffId,
    scan.eventId,
    scan.method,
    scan.method === 'QR' ? scan.code : null,
    scan.method === 'MANUAL' ? scan.ticketId : null,
    scan.scannedAt,
    scan.localResult,
    scan.localReason ?? null,
  );
}

/** The oldest queued scans of this staff member, ready to upload. */
export async function queuedScans(staffId: string, limit: number): Promise<OfflineScan[]> {
  const rows = await (await db()).getAllAsync<OutboxRow>(
    'SELECT * FROM outbox WHERE staff_id = ? ORDER BY scanned_at LIMIT ?',
    staffId,
    limit,
  );
  return rows.map((r) => {
    const base = {
      clientScanId: r.client_scan_id,
      eventId: r.event_id,
      scannedAt: r.scanned_at,
      localResult: r.local_result,
      ...(r.local_reason ? { localReason: r.local_reason } : {}),
    };
    return r.method === 'MANUAL'
      ? { ...base, method: 'MANUAL' as const, ticketId: r.ticket_id! }
      : { ...base, method: 'QR' as const, code: r.code! };
  });
}

export async function removeQueued(clientScanIds: string[]) {
  if (clientScanIds.length === 0) return;
  const conn = await db();
  await conn.runAsync(
    `DELETE FROM outbox WHERE client_scan_id IN (${clientScanIds.map(() => '?').join(',')})`,
    ...clientScanIds,
  );
}

/** How many scans on this phone are still waiting to be uploaded (all staff). */
export async function countQueued(): Promise<number> {
  const row = await (await db()).getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outbox');
  return row?.n ?? 0;
}

/** On sign-out: forget the saved lists and events. Queued scans are only dropped when asked to. */
export async function clearOnSignOut({ dropQueued }: { dropQueued: boolean }) {
  const conn = await db();
  await conn.execAsync(`DELETE FROM tickets; DELETE FROM meta;${dropQueued ? ' DELETE FROM outbox;' : ''}`);
}
