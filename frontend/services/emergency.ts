import { supabase } from './supabase';
import type { NewRequestPayload, EmergencyType, LocationSource, RequestStatus } from '@/utils/emergency';
import type { Priority } from '@/utils/trip';

/**
 * Emergency request data access (Supabase table `emergency_requests`, migration 002).
 * Every call is real; nothing is simulated. Row Level Security limits each person to their own rows.
 * Creating a row records a DEMO request only. It does not contact or dispatch anything.
 * When the FastAPI backend arrives (Phase 13), only this file changes.
 */

export interface EmergencyRequest {
  id: string;
  reference: string;
  user_id: string;
  emergency_type: EmergencyType;
  for_self: boolean;
  patient_name: string;
  patient_age: number | null;
  contact_phone: string;
  pickup_address: string;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  location_source: LocationSource;
  status: RequestStatus;
  /** Set by the database from the category (migration 003). A demo rule, not clinical triage. */
  priority: Priority;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export type EmergencyErrorCode =
  | 'not_configured'
  | 'network'
  | 'active_exists'
  | 'not_found'
  | 'not_cancellable'
  | 'not_migrated'
  | 'forbidden'
  | 'invalid'
  | 'unknown';

export class EmergencyError extends Error {
  constructor(public code: EmergencyErrorCode, message: string) {
    super(message);
    this.name = 'EmergencyError';
  }
}

const MESSAGES: Record<EmergencyErrorCode, string> = {
  not_configured: 'Supabase is not configured, so requests cannot be saved.',
  network: 'Could not reach the server. Check your connection and try again.',
  active_exists: 'You already have an active request. Open it, or cancel it before creating another.',
  not_found: 'This request was not found.',
  not_cancellable: 'This request can no longer be cancelled here.',
  not_migrated: 'The emergency_requests table is missing. Run database/migrations/002_emergency_requests.sql in Supabase, then try again.',
  forbidden: 'You do not have permission to do that.',
  invalid: 'Some details were rejected by the server. Please check them and try again.',
  unknown: 'Something went wrong. Please try again.',
};

interface PgLike {
  code?: string;
  message?: string;
}

/** Turns a Supabase / network error into an EmergencyError without leaking raw database text. */
export function mapEmergencyError(e: unknown): EmergencyError {
  if (e instanceof EmergencyError) return e;
  const err = (typeof e === 'object' && e ? e : {}) as PgLike;
  const msg = err.message ?? (e instanceof Error ? e.message : '');
  let code: EmergencyErrorCode = 'unknown';
  if (err.code === '23505') code = 'active_exists';
  else if (err.code === '42501') code = 'forbidden';
  else if (err.code === '23514' || err.code === '22P02' || err.code === '23502') code = 'invalid';
  else if (err.code === '42P01' || err.code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(msg)) code = 'not_migrated';
  else if (/network|fetch|timeout|failed to fetch/i.test(msg)) code = 'network';
  return new EmergencyError(code, MESSAGES[code]);
}

function client() {
  if (!supabase) throw new EmergencyError('not_configured', MESSAGES.not_configured);
  return supabase;
}

export async function createRequest(payload: NewRequestPayload): Promise<EmergencyRequest> {
  const db = client();
  try {
    const { data, error } = await db.from('emergency_requests').insert(payload).select('*').single();
    if (error) throw error;
    return data as EmergencyRequest;
  } catch (e) {
    throw mapEmergencyError(e);
  }
}

export async function fetchRequest(id: string): Promise<EmergencyRequest> {
  const db = client();
  try {
    const { data, error } = await db.from('emergency_requests').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) throw new EmergencyError('not_found', MESSAGES.not_found);
    return data as EmergencyRequest;
  } catch (e) {
    throw mapEmergencyError(e);
  }
}

/** Newest first. RLS returns only the signed-in person's rows. */
export async function listMyRequests(): Promise<EmergencyRequest[]> {
  const db = client();
  try {
    const { data, error } = await db
      .from('emergency_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []) as EmergencyRequest[];
  } catch (e) {
    throw mapEmergencyError(e);
  }
}

/** Cancels a request. The database only allows submitted / assigned / en_route requests to be cancelled. */
export async function cancelRequest(id: string): Promise<EmergencyRequest> {
  const db = client();
  try {
    const { data, error } = await db
      .from('emergency_requests')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new EmergencyError('not_cancellable', MESSAGES.not_cancellable);
    return data as EmergencyRequest;
  } catch (e) {
    throw mapEmergencyError(e);
  }
}
