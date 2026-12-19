// Shapes shared with the backend gate API (Backend/src/modules/gate).
// Kept in line with the backend schema (StaffAccount, ScanRecord, ScanRejectReason).

export type RejectReason =
  | 'INVALID'
  | 'ALREADY_USED'
  | 'REFUNDED'
  | 'TRANSFERRED_AWAY'
  | 'WRONG_EVENT'
  | 'EVENT_CANCELLED'
  | 'INVITATION_CANCELLED';

// What an account may do in the app, given by a super admin on the website (the server checks again)
export type Ability = 'SCAN' | 'GUEST_LIST' | 'SEND_INVITATIONS' | 'RESEND_INVITATIONS';

export interface Staff {
  id: string;
  fullName: string;
  role: 'SCANNER' | 'APP_ADMIN';
  // Missing on logins saved before abilities existed: see abilitiesOf in lib/access.ts
  superAdmin?: boolean;
  permissions?: Ability[];
}

export interface LoginResult {
  token: string;
  staff: Staff;
}

// No prices or revenue anywhere in the app (FR-APP-08)
export interface GateEvent {
  id: string;
  name: string;
  venueName: string;
  startAt: string; // ISO date
  seated: boolean;
  // assigned to this staff member now; invitations from the app need it (super admins: any event)
  assigned?: boolean;
}

// Guest invitations (same limit and list as the website console)
export type InvitationGroup = 'FAMILY' | 'FRIENDS';
export interface Invitation {
  id: string;
  guestName: string;
  guestEmail: string;
  group: InvitationGroup;
  status: 'VALID' | 'USED' | 'CANCELLED';
  usedAt: string | null;
  emailedAt: string | null;
  emailError: string | null;
  createdAt: string;
  sentFrom: 'APP' | 'WEBSITE';
}
export interface InvitationList {
  event: { id: string; name: string; startAt: string };
  quota: number;
  sent: number;
  remaining: number;
  checkedIn: number;
  byGroup: Partial<Record<InvitationGroup, number>>;
  invitations: Invitation[];
}
export interface NewGuest {
  name: string;
  email: string;
  group: InvitationGroup;
}

export interface ScanRequest {
  clientScanId: string; // generated on the device (FR-APP-26)
  eventId: string;
  code: string;
}

export type ScanResponse =
  | {
      result: 'ACCEPTED';
      attendeeName: string;
      seat?: string; // seated venues (FR-APP-11)
      category: string; // standing venues show the category (FR-APP-12)
    }
  | {
      result: 'REJECTED';
      reason: RejectReason;
      usedAt?: string; // ISO date, sent for ALREADY_USED: when the ticket was admitted
    };

// CANCELLED is only used by guest invitations, which come in the same list as tickets
export type TicketStatus = 'VALID' | 'USED' | 'REFUNDED' | 'VOID' | 'CANCELLED';

// One ticket of the guest list the phone saves for offline scanning.
// The QR code itself never reaches the phone, only its SHA-256 hash.
export interface ManifestTicket {
  id: string;
  qrHash: string;
  attendeeName: string;
  category: string;
  seat?: string;
  status: TicketStatus;
  usedAt: string | null;
}

// GET /api/gate/events/:eventId/manifest
export interface Manifest {
  eventId: string;
  eventStatus: 'DRAFT' | 'PUBLISHED' | 'CANCELLED';
  generatedAt: string; // sent back as `since` on the next refresh
  full: boolean; // false: only the tickets changed since `since`
  tickets: ManifestTicket[];
}

// A scan made with no connection, waiting in the phone's queue (POST /api/gate/scans/sync)
export type OfflineScan = {
  clientScanId: string;
  eventId: string;
  scannedAt: string; // ISO date, when the guest was at the gate
  localResult: 'ACCEPTED' | 'REJECTED'; // what the phone showed
  localReason?: RejectReason;
} & ({ method: 'QR'; code: string } | { method: 'MANUAL'; ticketId: string });

export type OfflineScanOutcome =
  | { clientScanId: string; status: 'SAVED' | 'DUPLICATE'; result: 'ACCEPTED' | 'REJECTED'; conflict: boolean }
  | { clientScanId: string; status: 'REFUSED'; message: string };

export interface ManualAdmitRequest {
  clientScanId: string;
  eventId: string;
  ticketId: string;
}

export interface GateApi {
  login(username: string, password: string, deviceId: string): Promise<LoginResult>;
  getMe(token: string): Promise<Staff>;
  getAssignedEvents(token: string): Promise<GateEvent[]>;
  scan(token: string, req: ScanRequest): Promise<ScanResponse>;
  admitManually(token: string, req: ManualAdmitRequest): Promise<ScanResponse>;
  getManifest(token: string, eventId: string, since?: string): Promise<Manifest>;
  syncScans(token: string, scans: OfflineScan[]): Promise<OfflineScanOutcome[]>;
  getInvitations(token: string, eventId: string): Promise<InvitationList>;
  sendInvitations(token: string, eventId: string, guests: NewGuest[]): Promise<InvitationList>;
  resendInvitation(token: string, invitationId: string): Promise<InvitationList>;
}
