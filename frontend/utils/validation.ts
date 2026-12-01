/** Pure validation helpers (no React or native imports, so they are easy to unit test). */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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

/** Valid when the national number (digits only) has the right length for the country. */
export function isValidPhone(national: string, country: Country): boolean {
  const n = digitsOnly(national).replace(/^0+/, '');
  return n.length >= country.minDigits && n.length <= country.maxDigits;
}

/** Builds an E.164 number such as +919876543210. */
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

/** The three rules shown on the Figma "New password" screen. */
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

/** Login and recovery accept an email or a mobile number. */
export function classifyIdentifier(raw: string): IdentifierKind {
  const v = raw.trim();
  if (v.length === 0) return 'invalid';
  if (v.includes('@')) return isEmail(v) ? 'email' : 'invalid';
  return digitsOnly(v).length >= 7 ? 'phone' : 'invalid';
}

/** Turns what a person typed into E.164. A leading + is kept, otherwise the default dial code is used. */
export function identifierToPhone(raw: string, defaultDial: string): string {
  const v = raw.trim();
  if (v.startsWith('+')) return '+' + digitsOnly(v);
  return toE164(v, defaultDial);
}
