import { normalizePhone, isValidE164 } from '@/utils/emergency';
import { isValidFullName } from '@/utils/validation';
import type { Language } from '@/i18n';

export interface EmergencyContact {
  id: string;
  user_id: string;
  name: string;
  relationship: string;
  phone: string;
  created_at?: string;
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
}

export function validateEmergencyContact(
  name: string,
  phone: string,
  relationship: string,
  dialCode = '+91',
): { ok: true; value: { name: string; relationship: string; phone: string } } | { ok: false; errors: ContactDraftErrors } {
  const errors: ContactDraftErrors = {};
  const trimmedName = name.trim();
  const normalizedPhone = normalizePhone(phone, dialCode);
  if (!isValidFullName(trimmedName)) {
    errors.name = 'Enter a contact name (at least 2 characters).';
  }
  if (!isValidE164(normalizedPhone)) {
    errors.phone = 'Enter a valid 8–15 digit phone number.';
  }
  if (errors.name || errors.phone) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: trimmedName,
      relationship: relationship.trim() || 'Emergency Contact',
      phone: normalizedPhone,
    },
  };
}
