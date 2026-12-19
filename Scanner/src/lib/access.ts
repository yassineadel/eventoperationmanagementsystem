// What the signed-in account may do in the app. The server decides (a super admin sets it on the
// website) and checks every request again; the app uses this only to show the right screens.
import type { Ability, GateEvent, Staff } from '@/api/types';

/** The account's abilities. A login saved before abilities existed falls back to what its role did. */
export function abilitiesOf(staff: Staff | null): Ability[] {
  if (!staff) return [];
  if (staff.permissions) return staff.permissions;
  return staff.role === 'SCANNER' ? ['SCAN', 'GUEST_LIST'] : [];
}

export const can = (staff: Staff | null, ability: Ability) => abilitiesOf(staff).includes(ability);

/** Whether this account can open the scanning side of an event (camera or guest list). */
export const canCheckIn = (staff: Staff | null) => can(staff, 'SCAN') || can(staff, 'GUEST_LIST');

/** Invitations from the app: the ability, and an assignment to the event (super admins: any event). */
export const canInviteFor = (staff: Staff | null, event: GateEvent) =>
  (can(staff, 'SEND_INVITATIONS') || can(staff, 'RESEND_INVITATIONS')) && (!!staff?.superAdmin || !!event.assigned);
