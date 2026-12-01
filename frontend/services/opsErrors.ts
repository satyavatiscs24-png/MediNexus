/**
 * Maps database / network errors from the driver, hospital, dispatcher and admin features to safe messages.
 * The database functions (migration 003) raise short codes such as "ls_taken"; raw database text is never shown.
 */
export type OpsErrorCode =
  | 'not_configured' | 'network' | 'not_migrated' | 'forbidden' | 'not_driver' | 'not_staff' | 'not_online' | 'busy'
  | 'taken' | 'conflict' | 'bad_transition' | 'not_found' | 'no_hospital' | 'invalid' | 'duplicate_ambulance'
  | 'already_has_role' | 'duplicate' | 'unknown';

export class OpsError extends Error {
  constructor(public code: OpsErrorCode, message: string) {
    super(message);
    this.name = 'OpsError';
  }
}

export const OPS_MESSAGES: Record<OpsErrorCode, string> = {
  not_configured: 'Supabase is not configured, so this cannot be saved.',
  network: 'Could not reach the server. Check your connection and try again.',
  not_migrated: 'The driver and hospital tables are missing. Run database/migrations/003_driver_hospital_dispatch.sql in Supabase, then try again.',
  forbidden: 'You do not have permission to do that.',
  not_driver: 'This account is not an approved ambulance driver.',
  not_staff: 'This account is not approved hospital staff.',
  not_online: 'That driver is offline. Go online first.',
  busy: 'This driver already has an open trip. Finish it first.',
  taken: 'Another driver or dispatcher already took this request.',
  conflict: 'This was just changed by someone else. Refreshed — please check and try again.',
  bad_transition: 'That step is not allowed right now.',
  not_found: 'This item was not found, or you cannot access it.',
  no_hospital: 'Choose a destination hospital before heading there.',
  invalid: 'Some details were rejected. Please check them and try again.',
  duplicate_ambulance: 'Another approved driver already uses this ambulance registration.',
  already_has_role: 'This account already has that role.',
  duplicate: 'You already have a pending application for this role.',
  unknown: 'Something went wrong. Please try again.',
};

const BY_MARKER: [string, OpsErrorCode][] = [
  ['ls_taken', 'taken'], ['ls_conflict', 'conflict'], ['ls_bad_transition', 'bad_transition'], ['ls_busy', 'busy'],
  ['ls_not_online', 'not_online'], ['ls_not_driver', 'not_driver'], ['ls_not_staff', 'not_staff'], ['ls_forbidden', 'forbidden'],
  ['ls_not_found', 'not_found'], ['ls_no_hospital', 'no_hospital'], ['ls_invalid', 'invalid'],
  ['ls_duplicate_ambulance', 'duplicate_ambulance'], ['ls_already_has_role', 'already_has_role'],
];

export function mapOpsError(e: unknown): OpsError {
  if (e instanceof OpsError) return e;
  const err = (typeof e === 'object' && e ? e : {}) as { code?: string; message?: string };
  const msg = err.message ?? (e instanceof Error ? e.message : '');
  for (const [marker, code] of BY_MARKER) if (msg.includes(marker)) return new OpsError(code, OPS_MESSAGES[code]);
  let code: OpsErrorCode = 'unknown';
  if (err.code === '23505') code = 'duplicate';
  else if (err.code === '42501') code = 'forbidden';
  else if (err.code === '23514' || err.code === '22P02' || err.code === '23502' || err.code === '23503') code = 'invalid';
  else if (err.code === '42P01' || err.code === '42883' || err.code === 'PGRST202' || err.code === 'PGRST205' ||
    /relation .* does not exist|Could not find the (table|function)/i.test(msg)) code = 'not_migrated';
  else if (/network|fetch|timeout|failed to fetch/i.test(msg)) code = 'network';
  return new OpsError(code, OPS_MESSAGES[code]);
}
