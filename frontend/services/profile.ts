import { supabase } from './supabase';
import type { ValidatedPersonalProfile } from '@/utils/profile';

/**
 * Profile data access. Every call hits the real Supabase tables under Row Level Security
 * (`id = auth.uid()`).
 */

export interface UserProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  home_address?: string | null;
  city?: string | null;
  state?: string | null;
  pin_code?: string | null;
}

export class ProfileError extends Error {
  constructor(public code: 'not_configured' | 'network' | 'not_found' | 'migration_required' | 'unknown', message: string) {
    super(message);
    this.name = 'ProfileError';
  }
}

const NETWORK_RE = /network|fetch|timeout|failed to fetch/i;

function toProfileError(e: unknown): ProfileError {
  if (e instanceof ProfileError) return e;
  const msg = typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : '';
  if (NETWORK_RE.test(msg)) return new ProfileError('network', 'Could not reach the server. Check your connection and try again.');
  return new ProfileError('unknown', msg || 'Something went wrong loading your profile. Please try again.');
}

export async function fetchProfile(userId: string): Promise<UserProfile> {
  if (!supabase) throw new ProfileError('not_configured', 'Supabase is not configured.');
  try {
    let { data, error } = await supabase
      .from('users')
      .select('id, full_name, email, phone, home_address, city, state, pin_code')
      .eq('id', userId)
      .maybeSingle();
    if (error && /home_address|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
      ({ data, error } = await supabase
        .from('users')
        .select('id, full_name, email, phone')
        .eq('id', userId)
        .maybeSingle());
    }
    if (error) throw error;
    if (!data) throw new ProfileError('not_found', 'Your profile row was not found. Run the database migration, then try again.');
    return data as UserProfile;
  } catch (e) {
    throw toProfileError(e);
  }
}

export async function fetchRoles(userId: string): Promise<string[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.from('user_roles').select('role').eq('user_id', userId);
    if (error) throw error;
    return (data ?? []).map((r: { role: string }) => r.role);
  } catch (e) {
    throw toProfileError(e);
  }
}

/** Saves the display name in the profile table and in the auth metadata so both stay in step. */
export async function updateFullName(userId: string, fullName: string): Promise<void> {
  if (!supabase) throw new ProfileError('not_configured', 'Supabase is not configured.');
  try {
    const name = fullName.trim();
    const { error } = await supabase.from('users').update({ full_name: name }).eq('id', userId);
    if (error) throw error;
    const meta = await supabase.auth.updateUser({ data: { full_name: name } });
    if (meta.error) throw meta.error;
  } catch (e) {
    throw toProfileError(e);
  }
}

export async function updatePersonalProfile(userId: string, input: ValidatedPersonalProfile): Promise<void> {
  if (!supabase) throw new ProfileError('not_configured', 'Supabase is not configured.');
  try {
    const { error } = await supabase
      .from('users')
      .update({
        full_name: input.full_name,
        phone: input.phone,
        home_address: input.home_address,
        city: input.city,
        state: input.state,
        pin_code: input.pin_code,
      })
      .eq('id', userId);

    if (error) {
      if (/home_address|city|state|pin_code|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
        await supabase.from('users').update({ full_name: input.full_name, phone: input.phone }).eq('id', userId);
        throw new ProfileError(
          'migration_required',
          'Name and mobile saved, but address columns require database migration 010_emergency_hospital_selection_and_profiles.sql.',
        );
      }
      throw error;
    }

    const meta = await supabase.auth.updateUser({
      data: { full_name: input.full_name, ...(input.phone ? { phone: input.phone } : {}) },
    });
    if (meta.error) throw meta.error;
  } catch (e) {
    throw toProfileError(e);
  }
}
