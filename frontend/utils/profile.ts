import { isValidE164, normalizePhone } from '@/utils/emergency';
import { isValidFullName } from '@/utils/validation';

/** Pure helpers for showing the signed-in person's details. No React, no network. */

export interface ProfileLike {
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  home_address?: string | null;
  city?: string | null;
  state?: string | null;
  pin_code?: string | null;
}

export interface PersonalProfileInput {
  fullName: string;
  phone: string;
  homeAddress: string;
  city: string;
  state: string;
  pinCode: string;
}

export interface PersonalProfileErrors {
  fullName?: string;
  phone?: string;
  homeAddress?: string;
  city?: string;
  state?: string;
  pinCode?: string;
}

export interface ValidatedPersonalProfile {
  full_name: string;
  phone: string | null;
  home_address: string | null;
  city: string | null;
  state: string | null;
  pin_code: string | null;
}

export function validatePersonalProfile(
  input: PersonalProfileInput,
  dialCode = '+91',
): { ok: true; value: ValidatedPersonalProfile } | { ok: false; errors: PersonalProfileErrors } {
  const errors: PersonalProfileErrors = {};
  const fullName = input.fullName.trim();
  if (!isValidFullName(fullName)) {
    errors.fullName = 'Enter your full name (at least 2 characters).';
  }

  const rawPhone = input.phone.trim();
  let normalizedPhone: string | null = null;
  if (rawPhone) {
    normalizedPhone = normalizePhone(rawPhone, dialCode);
    if (!isValidE164(normalizedPhone)) {
      errors.phone = 'Enter a valid mobile number with 8–15 digits.';
    }
  }

  const homeAddress = input.homeAddress.trim();
  if (homeAddress.length > 300) {
    errors.homeAddress = 'Home address can be 300 characters at most.';
  }

  const city = input.city.trim();
  if (city.length > 80) {
    errors.city = 'City can be 80 characters at most.';
  }

  const stateVal = input.state.trim();
  if (stateVal.length > 80) {
    errors.state = 'State can be 80 characters at most.';
  }

  const pinCode = input.pinCode.trim();
  if (pinCode && !/^[0-9]{4,10}$/.test(pinCode)) {
    errors.pinCode = 'PIN code must be 4–10 digits.';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      full_name: fullName,
      phone: normalizedPhone,
      home_address: homeAddress || null,
      city: city || null,
      state: stateVal || null,
      pin_code: pinCode || null,
    },
  };
}

export interface AuthUserLike {
  email?: string | null;
  phone?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Best available full name: profile row, then sign-up metadata, else empty string. */
export function resolveFullName(profile: ProfileLike | null, user: AuthUserLike | null): string {
  return clean(profile?.full_name) || clean(user?.user_metadata?.full_name) || clean(user?.user_metadata?.name);
}

export function resolveEmail(profile: ProfileLike | null, user: AuthUserLike | null): string {
  return clean(profile?.email) || clean(user?.email);
}

/** E.164 phone from the profile row or the auth user, or empty string. */
export function resolvePhone(profile: ProfileLike | null, user: AuthUserLike | null): string {
  return clean(profile?.phone) || clean(user?.user_metadata?.phone) || clean(user?.phone);
}

export function firstName(fullName: string): string {
  return clean(fullName).split(/\s+/)[0] ?? '';
}

/** Up to two capital letters for the avatar. "Maya Patel" -> "MP", "maya" -> "M", "" -> "?". */
export function initials(fullName: string, email = ''): string {
  const words = clean(fullName).split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0][0].toUpperCase();
  const e = clean(email);
  return e ? e[0].toUpperCase() : '?';
}

/** Figma greeting is "Hello, Welcome to LifeSaver!". With a known name it becomes "Hello, Maya!". */
export function greetingFor(fullName: string): string {
  const first = firstName(fullName);
  return first ? `Hello, ${first}!` : 'Hello, Welcome to LifeSaver!';
}

const ROLE_LABELS: Record<string, string> = {
  citizen: 'Citizen',
  dispatcher: 'Dispatcher',
  driver: 'Driver',
  hospital_staff: 'Hospital staff',
  admin: 'Administrator',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/_/g, ' ');
}

const DIAL_CODES = ['+971', '+91', '+44', '+61', '+1']; // longest first within shared prefixes

/** "+919876543210" -> "+91 ••• ••• 3210" (Figma Profile row). Unknown or empty numbers give "No mobile number". */
export function maskedPhone(e164: string): string {
  const p = clean(e164);
  if (!p.startsWith('+') || p.replace(/\D/g, '').length < 6) return 'No mobile number';
  const dial = DIAL_CODES.find((d) => p.startsWith(d)) ?? p.slice(0, 3);
  return `${dial} ••• ••• ${p.replace(/\D/g, '').slice(-4)}`;
}
