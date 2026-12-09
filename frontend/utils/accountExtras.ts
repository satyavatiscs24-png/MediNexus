import { normalizePhone, isValidE164 } from '@/utils/emergency';
import { isValidFullName } from '@/utils/validation';
import type { Language } from '@/i18n';

export interface EmergencyContact {
  id: string;
  user_id: string;
  name: string;
  relationship: string;
  phone: string;
  priority_order: number;
  created_at?: string;
}

export function formatContactPriorityLabel(order: number): string {
  const n = Math.max(1, Math.floor(Number(order) || 1));
  if (n === 1) return 'Primary (1)';
  if (n === 2) return 'Secondary (2)';
  if (n === 3) return 'Third (3)';
  return `Priority #${n}`;
}

export function sortContactsByPriority(contacts: readonly EmergencyContact[]): EmergencyContact[] {
  return [...contacts].sort((a, b) => {
    const pa = Number(a.priority_order || 999);
    const pb = Number(b.priority_order || 999);
    if (pa !== pb) return pa - pb;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

export interface NotificationPrefs {
  trip_updates: boolean;
  emergency_alerts: boolean;
  health_reminders: boolean;
  sms_fallback: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  trip_updates: true,
  emergency_alerts: true,
  health_reminders: true,
  sms_fallback: false,
};

export const LANGUAGE_OPTIONS: readonly { code: Language; label: string; nativeLabel: string }[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
];

export interface ContactDraftErrors {
  name?: string;
  phone?: string;
  priorityOrder?: string;
}

export function validateEmergencyContact(
  name: string,
  phone: string,
  relationship: string,
  dialCode = '+91',
  priorityOrder: number | string = 1,
): { ok: true; value: { name: string; relationship: string; phone: string; priority_order: number } } | { ok: false; errors: ContactDraftErrors } {
  const errors: ContactDraftErrors = {};
  const trimmedName = name.trim();
  const normalizedPhone = normalizePhone(phone, dialCode);
  const parsedPriority = Number(priorityOrder);
  if (!isValidFullName(trimmedName)) {
    errors.name = 'Enter a contact name (at least 2 characters).';
  }
  if (!isValidE164(normalizedPhone)) {
    errors.phone = 'Enter a valid 8–15 digit phone number.';
  }
  if (!Number.isInteger(parsedPriority) || parsedPriority < 1 || parsedPriority > 20) {
    errors.priorityOrder = 'Priority must be a whole number from 1 to 20.';
  }
  if (errors.name || errors.phone || errors.priorityOrder) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: trimmedName,
      relationship: relationship.trim() || 'Emergency Contact',
      phone: normalizedPhone,
      priority_order: parsedPriority,
    },
  };
}

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

export interface MedicalProfile {
  blood_group: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  resting_heart_rate: number | null;
  allergies: string | null;
  chronic_conditions: string | null;
  medical_notes: string | null;
}

export interface MedicalProfileErrors {
  blood_group?: string;
  height_cm?: string;
  weight_kg?: string;
  resting_heart_rate?: string;
  allergies?: string;
  chronic_conditions?: string;
  medical_notes?: string;
}

export function validateMedicalProfile(input: {
  bloodGroup: string;
  heightCm: string;
  weightKg: string;
  restingHeartRate: string;
  allergies: string;
  chronicConditions: string;
  medicalNotes: string;
}): { ok: true; value: MedicalProfile } | { ok: false; errors: MedicalProfileErrors } {
  const errors: MedicalProfileErrors = {};
  const bg = input.bloodGroup.trim().toUpperCase();
  if (bg && !(BLOOD_GROUPS as readonly string[]).includes(bg)) {
    errors.blood_group = 'Choose A+, A-, B+, B-, AB+, AB-, O+, or O-.';
  }

  let heightCm: number | null = null;
  if (input.heightCm.trim()) {
    const h = Number(input.heightCm.trim());
    if (!Number.isFinite(h) || h < 30 || h > 260) {
      errors.height_cm = 'Enter height in cm between 30 and 260.';
    } else {
      heightCm = Math.round(h * 10) / 10;
    }
  }

  let weightKg: number | null = null;
  if (input.weightKg.trim()) {
    const w = Number(input.weightKg.trim());
    if (!Number.isFinite(w) || w < 2 || w > 350) {
      errors.weight_kg = 'Enter weight in kg between 2 and 350.';
    } else {
      weightKg = Math.round(w * 10) / 10;
    }
  }

  let hr: number | null = null;
  if (input.restingHeartRate.trim()) {
    const n = Number(input.restingHeartRate.trim());
    if (!Number.isInteger(n) || n < 25 || n > 240) {
      errors.resting_heart_rate = 'Enter manual resting heart rate between 25 and 240 bpm.';
    } else {
      hr = n;
    }
  }

  const allergies = input.allergies.trim();
  const conditions = input.chronicConditions.trim();
  const notes = input.medicalNotes.trim();
  if (allergies.length > 300) errors.allergies = 'Allergies can be 300 characters at most.';
  if (conditions.length > 300) errors.chronic_conditions = 'Medical conditions can be 300 characters at most.';
  if (notes.length > 600) errors.medical_notes = 'Other medical notes can be 600 characters at most.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      blood_group: bg || null,
      height_cm: heightCm,
      weight_kg: weightKg,
      resting_heart_rate: hr,
      allergies: allergies || null,
      chronic_conditions: conditions || null,
      medical_notes: notes || null,
    },
  };
}
