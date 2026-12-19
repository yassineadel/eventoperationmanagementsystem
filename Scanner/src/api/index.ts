import {
  httpAdmitManually,
  httpGetAssignedEvents,
  httpGetInvitations,
  httpGetManifest,
  httpGetMe,
  httpLogin,
  httpResendInvitation,
  httpScan,
  httpSendInvitations,
  httpSyncScans,
} from './http';
import type { GateApi } from './types';

// The real backend for everything: login, events, scanning, manual admission, the offline guest list
// and guest invitations.
export const api: GateApi = {
  login: httpLogin,
  getMe: httpGetMe,
  getAssignedEvents: httpGetAssignedEvents,
  scan: httpScan,
  admitManually: httpAdmitManually,
  getManifest: httpGetManifest,
  syncScans: httpSyncScans,
  getInvitations: httpGetInvitations,
  sendInvitations: httpSendInvitations,
  resendInvitation: httpResendInvitation,
};

export { ApiError, NetworkError, SignedOutError, setSignedOutHandler } from './http';
export * from './types';
