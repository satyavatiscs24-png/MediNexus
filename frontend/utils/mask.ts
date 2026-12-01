/** Masks a contact for display, matching the Figma copy (a••••@example.com, +1 ••• ••• 0148). */

export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return email;
  return `${email[0]}••••${email.slice(at)}`;
}

export function maskPhone(e164: string, dial: string): string {
  const digits = e164.replace(/\D/g, '');
  return `${dial} ••• ••• ${digits.slice(-4)}`;
}

/** Masks either kind of contact. The dial code is only used for phone numbers. */
export function maskContact(contact: string, dial = '+91'): string {
  return contact.includes('@') ? maskEmail(contact) : maskPhone(contact, dial);
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}
