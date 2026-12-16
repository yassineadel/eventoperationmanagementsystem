import { httpAdmitManually, httpGetAssignedEvents, httpGetManifest, httpGetMe, httpLogin, httpScan, httpSyncScans } from './http';
import type { GateApi } from './types';

// The real backend for everything: login, events, scanning, manual admission and the offline guest list.
export const api: GateApi = {
  login: httpLogin,
  getMe: httpGetMe,
  getAssignedEvents: httpGetAssignedEvents,
  scan: httpScan,
  admitManually: httpAdmitManually,
  getManifest: httpGetManifest,
  syncScans: httpSyncScans,
};

export { ApiError, NetworkError, SignedOutError, setSignedOutHandler } from './http';
export * from './types';
