/** Pure rules for the emergency request flow. No React, no network, no device APIs. */

export type EmergencyType = 'accident_injury' | 'heart_breathing' | 'pregnancy' | 'burns_fire' | 'other_medical';
export type RequestStatus = 'submitted' | 'assigned' | 'en_route' | 'arrived' | 'completed' | 'cancelled';
export type LocationSource = 'gps' | 'manual';

export const EMERGENCY_TYPES: readonly { id: EmergencyType; label: string; hint: string }[] = [
  { id: 'accident_injury', label: 'Accident or injury', hint: 'Road accident, fall or physical injury' },
  { id: 'heart_breathing', label: 'Heart or breathing', hint: 'Chest pain or trouble breathing' },
  { id: 'pregnancy', label: 'Pregnancy', hint: 'Labour or pregnancy complication' },
  { id: 'burns_fire', label: 'Burns or fire', hint: 'Burns, smoke or fire injury' },
  { id: 'other_medical', label: 'Other medical', hint: 'Anything else that needs care' },
];

export const typeLabel = (id: string): string => EMERGENCY_TYPES.find((t) => t.id === id)?.label ?? 'Emergency';

export interface DraftLocation {
  source: LocationSource;
  address: string;
  latitude?: number;
  longitude?: number;
  /** GPS accuracy in metres, when known. */
  accuracy?: number;
}

export interface RequestDraft {
  type: EmergencyType | null;
  forSelf: boolean;
  /** Only used when the patient is someone else. */
  patientName: string;
  /** Text as typed; empty means not given. */
  patientAge: string;
  contactPhone: string;
  notes: string;
  location: DraftLocation | null;
  receivingHospitalId?: string | null;
  receivingHospitalName?: string | null;
}

export const emptyDraft = (): RequestDraft => ({
  type: null,
  forSelf: true,
  patientName: '',
  patientAge: '',
  contactPhone: '',
  notes: '',
  location: null,
  receivingHospitalId: null,
  receivingHospitalName: null,
});

/** Row shape accepted by the database insert (see migration 002 & 010). */
export interface NewRequestPayload {
  emergency_type: EmergencyType;
  for_self: boolean;
  patient_name: string;
  patient_age: number | null;
  contact_phone: string;
  pickup_address: string;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  location_source: LocationSource;
  receiving_hospital_id?: string | null;
}

/* ------------------------- field rules ------------------------- */

/** "98765 43210" + "+91" -> "+919876543210". Keeps an existing "+" prefix. Returns '' if impossible. */
export function normalizePhone(raw: string, defaultDial: string): string {
  const t = raw.trim();
  if (!t) return '';
  const digits = t.replace(/\D/g, '');
  if (!digits) return '';
  if (t.startsWith('+')) return `+${digits}`;
  return `${defaultDial}${digits.replace(/^0+/, '')}`;
}

export const isValidE164 = (p: string): boolean => /^\+[0-9]{8,15}$/.test(p);

export function validateAddress(address: string): string | undefined {
  const t = address.trim();
  if (t.length < 5) return 'Enter the pickup address (at least 5 characters).';
  if (t.length > 300) return 'The address is too long (300 characters at most).';
  return undefined;
}

/** Empty is allowed. Otherwise a whole number from 0 to 120. */
export function parseAge(text: string): { value: number | null; error?: string } {
  const t = text.trim();
  if (!t) return { value: null };
  if (!/^\d{1,3}$/.test(t) || Number(t) > 120) return { value: null, error: 'Enter an age from 0 to 120, or leave it empty.' };
  return { value: Number(t) };
}

export interface DraftErrors {
  type?: string;
  patientName?: string;
  patientAge?: string;
  contactPhone?: string;
  location?: string;
  notes?: string;
}

export type BuildResult = { ok: true; payload: NewRequestPayload } | { ok: false; errors: DraftErrors };

/**
 * Validates the draft and builds the insert payload.
 * `profileName` is the signed-in person's name, used when the patient is "Myself".
 */
export function buildPayload(draft: RequestDraft, profileName: string, defaultDial: string): BuildResult {
  const errors: DraftErrors = {};
  if (!draft.type) errors.type = 'Choose the closest emergency type.';

  if (!draft.location) errors.location = 'Choose where the ambulance should come.';
  else {
    const e = validateAddress(draft.location.address);
    if (e) errors.location = e;
  }

  const patientName = draft.forSelf ? profileName.trim() : draft.patientName.trim();
  if (patientName.length < 2) {
    errors.patientName = draft.forSelf
      ? 'Add your name in Profile > Personal information first.'
      : 'Enter the patient’s name.';
  } else if (patientName.length > 100) errors.patientName = 'The name is too long (100 characters at most).';

  const age = parseAge(draft.patientAge);
  if (age.error) errors.patientAge = age.error;

  const phone = normalizePhone(draft.contactPhone, defaultDial);
  if (!isValidE164(phone)) errors.contactPhone = 'Enter a phone number the responders can call.';

  if (draft.notes.length > 500) errors.notes = 'Notes can be 500 characters at most.';

  if (Object.keys(errors).length > 0 || !draft.type || !draft.location) return { ok: false, errors };

  const loc = draft.location;
  const hasCoords = loc.source === 'gps' && typeof loc.latitude === 'number' && typeof loc.longitude === 'number';
  const notes = draft.notes.trim();
  return {
    ok: true,
    payload: {
      emergency_type: draft.type,
      for_self: draft.forSelf,
      patient_name: patientName,
      patient_age: age.value,
      contact_phone: phone,
      pickup_address: loc.address.trim(),
      notes: notes ? notes : null,
      latitude: hasCoords ? (loc.latitude as number) : null,
      longitude: hasCoords ? (loc.longitude as number) : null,
      location_source: hasCoords ? 'gps' : 'manual',
      ...(draft.receivingHospitalId ? { receiving_hospital_id: draft.receivingHospitalId } : {}),
    },
  };
}

/* ------------------------- status ------------------------- */

export type StatusTone = 'success' | 'info' | 'emergency' | 'warning' | 'neutral';

export interface StatusInfo {
  label: string;
  tone: StatusTone;
  headline: string;
  body: string;
}

/** Honest wording: Phase 5 never assigns or dispatches an ambulance. */
export function statusInfo(status: RequestStatus): StatusInfo {
  switch (status) {
    case 'submitted':
      return {
        label: 'Request created',
        tone: 'info',
        headline: 'Request created',
        body: 'Waiting for a demo driver to accept. Nothing real has been dispatched.',
      };
    case 'assigned':
      return { label: 'Ambulance assigned', tone: 'success', headline: 'Ambulance assigned', body: 'A responder has been assigned to this request.' };
    case 'en_route':
      return { label: 'On the way', tone: 'success', headline: 'Ambulance on the way', body: 'The assigned ambulance is travelling to the pickup location.' };
    case 'arrived':
      return { label: 'Arrived', tone: 'success', headline: 'Ambulance arrived', body: 'The ambulance has reached the pickup location.' };
    case 'completed':
      return { label: 'Completed', tone: 'success', headline: 'Request completed', body: 'This request has been closed.' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral', headline: 'Request cancelled', body: 'This request was cancelled. No ambulance was dispatched.' };
  }
}

const ACTIVE: readonly RequestStatus[] = ['submitted', 'assigned', 'en_route', 'arrived'];
const CANCELLABLE: readonly RequestStatus[] = ['submitted', 'assigned', 'en_route'];
export const isActive = (s: RequestStatus): boolean => ACTIVE.includes(s);
export const canCancel = (s: RequestStatus): boolean => CANCELLABLE.includes(s);

export function splitRequests<T extends { status: RequestStatus }>(items: readonly T[]): { active: T[]; past: T[] } {
  return { active: items.filter((i) => isActive(i.status)), past: items.filter((i) => !isActive(i.status)) };
}

/* ------------------------- formatting ------------------------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today, 9:41 AM", "Yesterday, 4:05 PM" or "12 Nov, 9:41 AM" in the phone's local time. */
export function formatRequestTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown time';
  const h = d.getHours();
  const time = `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`;
}

/** Joins the non-empty, non-repeated parts of a reverse-geocoded address. */
export function buildAddressFromParts(parts: Array<string | null | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = (p ?? '').trim();
    const key = t.toLowerCase();
    if (t && !seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out.join(', ');
}

/** Used when the phone cannot turn coordinates into an address. */
export const coordinatesLabel = (lat: number, lng: number): string =>
  `Current location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;

export const sourceLabel = (s: LocationSource): string => (s === 'gps' ? 'Current location (GPS)' : 'Entered manually');
