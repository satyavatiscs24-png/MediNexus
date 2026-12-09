import { supabase } from './supabase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  sortContactsByPriority,
  type EmergencyContact,
  type MedicalProfile,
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
  const res1 = await supabase
    .from('emergency_contacts')
    .select('id,user_id,name,relationship,phone,priority_order,created_at')
    .eq('user_id', userId)
    .order('priority_order', { ascending: true })
    .order('created_at', { ascending: true });
  let rows = (res1.data ?? []) as Partial<EmergencyContact>[];
  let error = res1.error;
  if (error && /priority_order|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
    const res2 = await supabase
      .from('emergency_contacts')
      .select('id,user_id,name,relationship,phone,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    rows = (res2.data ?? []) as Partial<EmergencyContact>[];
    error = res2.error;
  }
  if (error) {
    throw new AccountExtrasError('Could not load emergency contacts right now.');
  }
  const normalized = rows.map((c, idx) => ({
    id: String(c.id),
    user_id: String(c.user_id),
    name: String(c.name ?? ''),
    relationship: String(c.relationship ?? 'Emergency Contact'),
    phone: String(c.phone ?? ''),
    priority_order: Number(c.priority_order ?? idx + 1),
    created_at: c.created_at,
  }));
  return sortContactsByPriority(normalized);
}

export async function addEmergencyContact(
  userId: string,
  input: { name: string; relationship: string; phone: string; priority_order?: number },
): Promise<EmergencyContact> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const pOrder = Number(input.priority_order ?? 1);
  const res1 = await supabase
    .from('emergency_contacts')
    .insert({ user_id: userId, name: input.name, relationship: input.relationship, phone: input.phone, priority_order: pOrder })
    .select('id,user_id,name,relationship,phone,priority_order,created_at')
    .single();
  let row = res1.data as Partial<EmergencyContact> | null;
  let error = res1.error;
  if (error && /priority_order|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
    const res2 = await supabase
      .from('emergency_contacts')
      .insert({ user_id: userId, name: input.name, relationship: input.relationship, phone: input.phone })
      .select('id,user_id,name,relationship,phone,created_at')
      .single();
    row = res2.data as Partial<EmergencyContact> | null;
    error = res2.error;
  }
  if (error || !row) {
    throw new AccountExtrasError('Could not save emergency contact. Check your connection and try again.');
  }
  return { ...(row as EmergencyContact), priority_order: Number(row.priority_order ?? pOrder) };
}

export async function updateEmergencyContact(
  userId: string,
  id: string,
  input: { name: string; relationship: string; phone: string; priority_order: number },
): Promise<EmergencyContact> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const pOrder = Number(input.priority_order ?? 1);
  const res1 = await supabase
    .from('emergency_contacts')
    .update({ name: input.name, relationship: input.relationship, phone: input.phone, priority_order: pOrder })
    .eq('id', id)
    .eq('user_id', userId)
    .select('id,user_id,name,relationship,phone,priority_order,created_at')
    .single();
  let row = res1.data as Partial<EmergencyContact> | null;
  let error = res1.error;
  if (error && /priority_order|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
    const res2 = await supabase
      .from('emergency_contacts')
      .update({ name: input.name, relationship: input.relationship, phone: input.phone })
      .eq('id', id)
      .eq('user_id', userId)
      .select('id,user_id,name,relationship,phone,created_at')
      .single();
    row = res2.data as Partial<EmergencyContact> | null;
    error = res2.error;
  }
  if (error || !row) {
    throw new AccountExtrasError('Could not update emergency contact. Check your connection and try again.');
  }
  return { ...(row as EmergencyContact), priority_order: Number(row.priority_order ?? pOrder) };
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

export async function fetchMedicalProfile(userId: string): Promise<MedicalProfile> {
  const empty: MedicalProfile = {
    blood_group: null,
    height_cm: null,
    weight_kg: null,
    resting_heart_rate: null,
    allergies: null,
    chronic_conditions: null,
    medical_notes: null,
  };
  if (!supabase) return empty;
  const res1 = await supabase
    .from('users')
    .select('blood_group,height_cm,weight_kg,resting_heart_rate,allergies,chronic_conditions,medical_notes')
    .eq('id', userId)
    .maybeSingle();
  if (res1.error && /height_cm|PGRST204|42703/i.test(`${res1.error.code ?? ''} ${res1.error.message ?? ''}`)) {
    const res2 = await supabase
      .from('users')
      .select('blood_group,allergies,chronic_conditions')
      .eq('id', userId)
      .maybeSingle();
    if (res2.error) throw new AccountExtrasError('Could not load medical profile.');
    const row = (res2.data ?? {}) as Partial<MedicalProfile>;
    return {
      ...empty,
      blood_group: row.blood_group ?? null,
      allergies: row.allergies ?? null,
      chronic_conditions: row.chronic_conditions ?? null,
    };
  }
  if (res1.error) throw new AccountExtrasError('Could not load medical profile.');
  const d = (res1.data ?? {}) as Partial<MedicalProfile>;
  return {
    blood_group: d.blood_group ?? null,
    height_cm: d.height_cm ?? null,
    weight_kg: d.weight_kg ?? null,
    resting_heart_rate: d.resting_heart_rate ?? null,
    allergies: d.allergies ?? null,
    chronic_conditions: d.chronic_conditions ?? null,
    medical_notes: d.medical_notes ?? null,
  };
}

export async function saveMedicalProfile(userId: string, profile: MedicalProfile): Promise<void> {
  if (!supabase) throw new AccountExtrasError('Supabase is not configured.');
  const nowIso = new Date().toISOString();
  const payloadWithTimestamp = { ...profile, medical_profile_updated_at: nowIso };
  const { error } = await supabase.from('users').update(payloadWithTimestamp).eq('id', userId);
  if (error) {
    if (/medical_profile_updated_at|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`) && !/height_cm|weight_kg|resting_heart_rate|medical_notes/i.test(error.message ?? '')) {
      const retry = await supabase.from('users').update(profile).eq('id', userId);
      if (!retry.error) return;
    }
    if (/height_cm|weight_kg|resting_heart_rate|medical_notes|PGRST204|42703/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) {
      await supabase
        .from('users')
        .update({
          blood_group: profile.blood_group,
          allergies: profile.allergies,
          chronic_conditions: profile.chronic_conditions,
        })
        .eq('id', userId);
      throw new AccountExtrasError(
        'Blood group, allergies, and conditions saved. Run migration 010_emergency_hospital_selection_and_profiles.sql for height, weight, manual heart rate, and medical notes.',
      );
    }
    throw new AccountExtrasError('Could not save medical profile. Check your connection and try again.');
  }
}
