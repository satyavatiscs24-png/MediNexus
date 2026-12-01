/**
 * Pure rules for the ambulance journey, hospital admission, capacity and location labels (Phases 6 and 7).
 * No React, no network. The database enforces the same rules (migration 003); these drive the UI and are unit tested.
 */

export type TripStatus =
  | 'assigned'
  | 'accepted'
  | 'en_route_pickup'
  | 'arrived_pickup'
  | 'patient_onboard'
  | 'en_route_hospital'
  | 'arrived_hospital'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type AdmissionStatus = 'incoming' | 'acknowledged' | 'ambulance_arrived' | 'admitted' | 'completed';
export type AmbulanceType = 'ALS' | 'BLS';
export type Priority = 'critical' | 'high' | 'medium';
export type PillTone = 'success' | 'info' | 'emergency' | 'warning' | 'neutral';

/** The journey in order (Figma/brief: Assigned -> ... -> Trip completed). */
export const JOURNEY: readonly TripStatus[] = [
  'assigned',
  'accepted',
  'en_route_pickup',
  'arrived_pickup',
  'patient_onboard',
  'en_route_hospital',
  'arrived_hospital',
  'completed',
];

const LABELS: Record<TripStatus, string> = {
  assigned: 'Assigned',
  accepted: 'Accepted',
  en_route_pickup: 'En route to pickup',
  arrived_pickup: 'Arrived at pickup',
  patient_onboard: 'Patient onboard',
  en_route_hospital: 'En route to hospital',
  arrived_hospital: 'Arrived at hospital',
  completed: 'Trip completed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};
export const tripLabel = (s: TripStatus): string => LABELS[s];

const OPEN: readonly TripStatus[] = [
  'assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital',
];
/** Still belongs to the driver (blocks a second trip). */
export const isOpenTrip = (s: TripStatus): boolean => OPEN.includes(s);
/** The ambulance is committed to the journey (offered-but-not-accepted does not count). */
export const isActiveJourney = (s: TripStatus): boolean => isOpenTrip(s) && s !== 'assigned';
export const isFinished = (s: TripStatus): boolean => s === 'completed' || s === 'rejected' || s === 'cancelled';

export function tripTone(s: TripStatus): PillTone {
  if (s === 'completed') return 'success';
  if (s === 'rejected' || s === 'cancelled') return 'neutral';
  if (s === 'assigned') return 'warning';
  return 'info';
}

/** The next step the driver may take, or null. Mirrors ls_trip_step_ok in the database (without cancel/reject). */
export function nextDriverStep(s: TripStatus): { next: TripStatus; action: string } | null {
  switch (s) {
    case 'accepted': return { next: 'en_route_pickup', action: 'Start trip to pickup' };
    case 'en_route_pickup': return { next: 'arrived_pickup', action: 'I have arrived at pickup' };
    case 'arrived_pickup': return { next: 'patient_onboard', action: 'Patient is onboard' };
    case 'patient_onboard': return { next: 'en_route_hospital', action: 'Start trip to hospital' };
    case 'en_route_hospital': return { next: 'arrived_hospital', action: 'I have arrived at hospital' };
    case 'arrived_hospital': return { next: 'completed', action: 'Complete trip' };
    default: return null;
  }
}

/** A hospital must be chosen before heading to it. */
export const needsHospitalForNext = (s: TripStatus, hospitalId: string | null): boolean =>
  s === 'patient_onboard' && !hospitalId;

export function journeyIndex(s: TripStatus): number {
  return JOURNEY.indexOf(s);
}

export type StepState = 'done' | 'current' | 'upcoming';
export function journeySteps(s: TripStatus): { status: TripStatus; label: string; state: StepState }[] {
  const idx = journeyIndex(s);
  return JOURNEY.map((j, i) => ({
    status: j,
    label: LABELS[j],
    state: idx < 0 ? 'upcoming' : i < idx ? 'done' : i === idx ? (s === 'completed' ? 'done' : 'current') : 'upcoming',
  }));
}

/* ------------------------- hospital admission ------------------------- */

const ADM_LABELS: Record<AdmissionStatus, string> = {
  incoming: 'Incoming patient',
  acknowledged: 'Hospital acknowledged',
  ambulance_arrived: 'Ambulance arrived',
  admitted: 'Patient admitted',
  completed: 'Emergency completed',
};
export const admissionLabel = (s: AdmissionStatus): string => ADM_LABELS[s];
export const ADMISSION_FLOW: readonly AdmissionStatus[] = ['incoming', 'acknowledged', 'ambulance_arrived', 'admitted', 'completed'];

export function admissionTone(s: AdmissionStatus): PillTone {
  if (s === 'completed') return 'success';
  if (s === 'admitted') return 'success';
  if (s === 'ambulance_arrived') return 'warning';
  return 'info';
}

export type AdmissionAction = { kind: 'acknowledge'; label: string } | { kind: 'advance'; next: AdmissionStatus; label: string };

/**
 * What staff can do now. `acknowledged` is only available while no acknowledgement exists.
 * 'ambulance_arrived' is set by the driver's arrival and cannot be set by staff.
 */
export function nextAdmissionAction(s: AdmissionStatus, acknowledged: boolean, tripStatus: TripStatus): AdmissionAction | null {
  if (tripStatus === 'cancelled' || tripStatus === 'rejected') return null;
  if (!acknowledged && (s === 'incoming' || s === 'ambulance_arrived')) return { kind: 'acknowledge', label: 'Acknowledge incoming patient' };
  if (s === 'ambulance_arrived') return { kind: 'advance', next: 'admitted', label: 'Mark patient admitted' };
  if (s === 'admitted') return { kind: 'advance', next: 'completed', label: 'Complete emergency' };
  return null;
}

/** Active = not finished at the hospital; cancelled incoming patients are listed as past. */
export function isActiveAdmission(a: { admission_status: AdmissionStatus; trip_status: TripStatus }): boolean {
  return a.admission_status !== 'completed' && a.trip_status !== 'cancelled';
}

/* ------------------------- priority ------------------------- */

export function priorityInfo(p: Priority): { label: string; tone: PillTone } {
  if (p === 'critical') return { label: 'CRITICAL', tone: 'emergency' };
  if (p === 'high') return { label: 'HIGH', tone: 'warning' };
  return { label: 'MEDIUM', tone: 'info' };
}

/* ------------------------- location labelling ------------------------- */

export type DriverLocationSource = 'gps' | 'demo';

/**
 * Honest label for a driver position. A demonstration position is never described as live tracking.
 * `fresh` is true for a real GPS fix that is recent enough to call "live".
 */
export function locationLabel(
  source: DriverLocationSource | null,
  updatedAt: string | null,
  now: Date = new Date(),
): { text: string; tone: PillTone; fresh: boolean } {
  if (!source || !updatedAt) return { text: 'No location shared yet', tone: 'neutral', fresh: false };
  if (source === 'demo') return { text: 'Demonstration location · not real tracking', tone: 'warning', fresh: false };
  const ageSec = Math.max(0, Math.round((now.getTime() - new Date(updatedAt).getTime()) / 1000));
  if (Number.isNaN(ageSec)) return { text: 'No location shared yet', tone: 'neutral', fresh: false };
  if (ageSec <= 120) return { text: `Phone GPS · updated ${ageSec < 10 ? 'just now' : `${ageSec}s ago`}`, tone: 'success', fresh: true };
  const min = Math.round(ageSec / 60);
  return { text: `Phone GPS · last seen ${min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`} (not live)`, tone: 'warning', fresh: false };
}

/** Demonstration points near a fictional centre, so a labelled demo can run without a real GPS. */
export function demoPosition(step: number, from?: { latitude: number; longitude: number }): { latitude: number; longitude: number } {
  const base = from ?? { latitude: 12.9716, longitude: 77.5946 };
  const d = 0.0009 * (step + 1);
  return { latitude: Number((base.latitude + d).toFixed(6)), longitude: Number((base.longitude + d / 2).toFixed(6)) };
}

/* ------------------------- ETA ------------------------- */

export function parseEta(raw: string): { value: number | null; error?: string } {
  const t = raw.trim();
  if (!t) return { value: null };
  if (!/^\d{1,3}$/.test(t)) return { value: null, error: 'Enter whole minutes, for example 12.' };
  const n = Number(t);
  if (n < 1 || n > 600) return { value: null, error: 'ETA must be between 1 and 600 minutes.' };
  return { value: n };
}
export const formatEta = (m: number | null): string => (m ? `${m} min (driver estimate)` : 'ETA not provided');

/* ------------------------- capacity ------------------------- */

export interface CapacityInput {
  general_total: string; general_available: string;
  emergency_total: string; emergency_available: string;
  icu_total: string; icu_available: string;
}
export interface CapacityNumbers {
  general_total: number; general_available: number;
  emergency_total: number; emergency_available: number;
  icu_total: number; icu_available: number;
}

export function validateCapacity(i: CapacityInput): { ok: true; values: CapacityNumbers } | { ok: false; errors: Partial<Record<keyof CapacityInput, string>> } {
  const errors: Partial<Record<keyof CapacityInput, string>> = {};
  const num = (k: keyof CapacityInput): number => {
    const t = i[k].trim();
    if (!/^\d{1,4}$/.test(t)) { errors[k] = 'Enter a whole number (0 to 9999).'; return 0; }
    return Number(t);
  };
  const v: CapacityNumbers = {
    general_total: num('general_total'), general_available: num('general_available'),
    emergency_total: num('emergency_total'), emergency_available: num('emergency_available'),
    icu_total: num('icu_total'), icu_available: num('icu_available'),
  };
  (['general', 'emergency', 'icu'] as const).forEach((g) => {
    const t = `${g}_total` as const; const a = `${g}_available` as const;
    if (!errors[a] && !errors[t] && v[a] > v[t]) errors[a] = 'Available beds cannot be more than the total.';
  });
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: v };
}

export type CapacitySource = 'manual_demo' | 'verified_integration';
export function capacitySourceLabel(source: CapacitySource, updatedAt: string | null): { text: string; tone: PillTone } {
  if (!updatedAt) return { text: 'Not updated yet · no availability data', tone: 'neutral' };
  if (source === 'verified_integration') return { text: 'Verified hospital integration', tone: 'success' };
  return { text: 'Entered manually by hospital staff · demonstration data, not verified', tone: 'warning' };
}
