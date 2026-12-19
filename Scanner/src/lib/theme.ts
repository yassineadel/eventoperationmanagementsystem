// High-contrast colours: results must read at a glance in a dark venue (FR-APP-10, NFR-25).
// Surfaces and accents follow Hafletna's Electric Blue identity (Midnight, Electric Blue, Sky).
import type { RejectReason } from '@/api/types';

export const colors = {
  bg: '#0c0a24', // a deeper Midnight, so the camera frame and results stand out
  surface: '#17123a', // Midnight
  border: '#2c2766',
  text: '#f4f6ff',
  muted: '#a9b4d8',
  primary: '#4c7dff', // Electric Blue
  primaryDeep: '#2f5bd8', // Deep Blue
  sky: '#8fb0ff',
  accept: '#14A44D',
  reject: '#DC2F3C',
  warn: '#B7791F', // "not checked": neither admit nor deny
  offline: '#F2A93B', // the offline badge and status
};

// What gate staff see for each reject reason (FR-APP-14). Every reason must have a message.
export const rejectLabels: Record<RejectReason, string> = {
  INVALID: 'Not a valid ticket',
  ALREADY_USED: 'Ticket already used',
  REFUNDED: 'Ticket was refunded',
  TRANSFERRED_AWAY: 'Ticket was transferred to someone else',
  WRONG_EVENT: 'Ticket is for a different event',
  EVENT_CANCELLED: 'Ticket cancelled (event cancelled or ticket voided)',
  INVITATION_CANCELLED: 'Invitation was cancelled by the organiser',
};

// Offline-only messages: the phone decided from its saved guest list
export const offlineLabels = {
  notOnList: 'Not on the offline list',
  notOnListHint: 'The server will check this ticket when the connection is back.',
  noList: 'The guest list has not been downloaded yet',
  noListHint: 'Connect to the internet once so this phone can save the guest list.',
};
