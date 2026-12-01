/** Pure helpers for showing the signed-in person's details. No React, no network. */

export interface ProfileLike {
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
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
