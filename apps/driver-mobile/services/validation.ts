/** Pure validation helpers for LifeSaver Driver auth and onboarding. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isEmail = (value: string): boolean => EMAIL_RE.test(value.trim());

export const digitsOnly = (value: string): string => value.replace(/\D/g, '');

export interface Country {
  name: string;
  dial: string;
  minDigits: number;
  maxDigits: number;
  example: string;
}

export const COUNTRIES: readonly Country[] = [
  { name: 'India', dial: '+91', minDigits: 10, maxDigits: 10, example: '98765 43210' },
  { name: 'United States', dial: '+1', minDigits: 10, maxDigits: 10, example: '(202) 555-0148' },
  { name: 'United Kingdom', dial: '+44', minDigits: 10, maxDigits: 10, example: '7400 123456' },
  { name: 'United Arab Emirates', dial: '+971', minDigits: 9, maxDigits: 9, example: '50 123 4567' },
  { name: 'Australia', dial: '+61', minDigits: 9, maxDigits: 9, example: '412 345 678' },
];

export const findCountry = (dial: string): Country =>
  COUNTRIES.find((c) => c.dial === dial) ?? COUNTRIES[0];

export function isValidPhone(national: string, country: Country): boolean {
  const n = digitsOnly(national).replace(/^0+/, '');
  return n.length >= country.minDigits && n.length <= country.maxDigits;
}

export function toE164(national: string, dial: string): string {
  return dial + digitsOnly(national).replace(/^0+/, '');
}

export const isValidFullName = (name: string): boolean => {
  const t = name.trim();
  return t.length >= 2 && /\p{L}/u.test(t);
};

export interface PasswordRules {
  length: boolean;
  letters: boolean;
  numberOrSymbol: boolean;
}

export function passwordRules(password: string): PasswordRules {
  return {
    length: password.length >= 8,
    letters: /[a-z]/.test(password) && /[A-Z]/.test(password),
    numberOrSymbol: /[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password),
  };
}

export const isPasswordStrong = (password: string): boolean => {
  const r = passwordRules(password);
  return r.length && r.letters && r.numberOrSymbol;
};

export type IdentifierKind = 'email' | 'phone' | 'invalid';

export function classifyIdentifier(raw: string): IdentifierKind {
  const v = raw.trim();
  if (v.length === 0) return 'invalid';
  if (v.includes('@')) return isEmail(v) ? 'email' : 'invalid';
  return digitsOnly(v).length >= 7 ? 'phone' : 'invalid';
}

export function identifierToPhone(raw: string, defaultDial: string): string {
  const v = raw.trim();
  if (v.startsWith('+')) return '+' + digitsOnly(v);
  return toE164(v, defaultDial);
}

export function maskContact(contact: string, dial = '+91'): string {
  const v = contact.trim();
  if (!v) return '';
  if (v.includes('@')) {
    const [local, domain] = v.split('@');
    const head = local.slice(0, 2);
    return `${head}***@${domain ?? ''}`;
  }
  const tail = v.slice(-4);
  return `${dial} ••••••${tail}`;
}

export function isValidLicenceNumber(val: string): boolean {
  const t = val.trim();
  return t.length >= 5 && t.length <= 30 && /^[A-Za-z0-9\-/\s]+$/.test(t);
}

export function isValidVehicleRegistration(val: string): boolean {
  const t = val.trim();
  return t.length >= 4 && t.length <= 20 && /^[A-Za-z0-9\-\s]+$/.test(t);
}

export function isFutureIsoDate(val: string, now: Date = new Date()): boolean {
  const t = val.trim();
  if (!ISO_DATE_RE.test(t)) return false;
  const parsed = Date.parse(`${t}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return parsed > todayUtc;
}
