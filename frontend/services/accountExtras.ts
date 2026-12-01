import { supabase } from './supabase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type EmergencyContact,
  type NotificationPrefs,
} from '@/utils/accountExtras';
import type { Language } from '@/i18n';

export class AccountExtrasError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountExtrasError';
  }
}

export async function listEmergencyContacts(userId: string): Promise<EmergencyContact[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('emergency_contacts')
    .select('id,user_id,name,relationship,phone,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) {
    throw new AccountExtrasError('Could not load emergency contacts right now.');
  }
  return (data ?? []) as EmergencyContact[];
}

export async function addEmergencyContact(
  userId: string,
  input: { name: string; relationship: string; phone: string },
): Promise<EmergencyContact> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const { data, error } = await supabase
    .from('emergency_contacts')
    .insert({ user_id: userId, name: input.name, relationship: input.relationship, phone: input.phone })
    .select('id,user_id,name,relationship,phone,created_at')
    .single();
  if (error || !data) {
    throw new AccountExtrasError('Could not save emergency contact. Check your connection and try again.');
  }
  return data as EmergencyContact;
}

export async function deleteEmergencyContact(userId: string, id: string): Promise<void> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const { error } = await supabase.from('emergency_contacts').delete().eq('id', id).eq('user_id', userId);
  if (error) {
    throw new AccountExtrasError('Could not remove emergency contact. Please try again.');
  }
}

export async function fetchNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  if (!supabase) return { ...DEFAULT_NOTIFICATION_PREFS };
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('trip_updates,emergency_alerts,health_reminders,sms_fallback')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return { ...DEFAULT_NOTIFICATION_PREFS };
  return {
    trip_updates: Boolean(data.trip_updates),
    emergency_alerts: Boolean(data.emergency_alerts),
    health_reminders: Boolean(data.health_reminders),
    sms_fallback: Boolean(data.sms_fallback),
  };
}

export async function saveNotificationPrefs(userId: string, prefs: NotificationPrefs): Promise<void> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const { error } = await supabase.from('notification_preferences').upsert(
    {
      user_id: userId,
      ...prefs,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );
  if (error) {
    throw new AccountExtrasError('Could not save notification preferences. Please try again.');
  }
}

/** Persists selected UI language in Supabase if migration 006 added public.users.language; ignores missing-column cleanly. */
export async function syncLanguagePreference(userId: string | null, language: Language): Promise<void> {
  if (!supabase || !userId) return;
  try {
    await supabase.from('users').update({ language }).eq('id', userId);
  } catch {
    // Non-blocking until migration 006 runs.
  }
}
