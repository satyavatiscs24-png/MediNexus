import type {
  DbTripStatus,
  DriverEmergencyStatus,
  DriverOffer,
  DriverProfile,
  DriverTripSummary,
  DriverUsageSummary,
  EquipmentChecklistPayload,
  EquipmentChecklistRecord,
  HospitalChoiceItem,
  PublicHospitalAvailability,
  VehicleIssuePayload,
  VehicleIssueRecord,
} from '@lifesaver/shared-types';
import { driverApiClient } from './api';
import { estimateEtaMinutes, haversineDistanceKm, type DriverLocationSource } from './driverLocation';
import { loadDriverEligibility } from './driverRegistration';
import { supabase } from './supabase';

/** Migration 008 RPCs (`trip_handoffs`, `confirm_patient_handoff`, etc.) are NOT deployed until 008 executes in Supabase. */
export const MIGRATION_008_FEATURES_AVAILABLE = false;

export const DB_TO_DRIVER_STATUS: Record<DbTripStatus, DriverEmergencyStatus> = {
  assigned: 'REQUEST_RECEIVED',
  accepted: 'ACCEPTED',
  en_route_pickup: 'EN_ROUTE_TO_PATIENT',
  arrived_pickup: 'ARRIVED_AT_PICKUP',
  patient_onboard: 'PATIENT_ONBOARD',
  en_route_hospital: 'EN_ROUTE_TO_HOSPITAL',
  arrived_hospital: 'ARRIVED_AT_HOSPITAL',
  completed: 'COMPLETED',
  rejected: 'CANCELLED',
  cancelled: 'CANCELLED',
};

export const DRIVER_TO_DB_STATUS: Partial<Record<DriverEmergencyStatus, DbTripStatus>> = {
  REQUEST_RECEIVED: 'assigned',
  ACCEPTED: 'accepted',
  EN_ROUTE_TO_PATIENT: 'en_route_pickup',
  ARRIVED_AT_PICKUP: 'arrived_pickup',
  PATIENT_ONBOARD: 'patient_onboard',
  EN_ROUTE_TO_HOSPITAL: 'en_route_hospital',
  ARRIVED_AT_HOSPITAL: 'arrived_hospital',
  HANDOFF_COMPLETED: 'completed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
};

export interface DriverNotificationRow {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  request_id: string | null;
  trip_id: string | null;
  read_at: string | null;
  created_at: string;
}

export class DriverDutyError extends Error {
  constructor(
    public code:
      | 'ineligible'
      | 'taken'
      | 'busy'
      | 'not_online'
      | 'needs_hospital'
      | 'conflict'
      | 'forbidden'
      | 'network'
      | 'unknown',
    message: string,
  ) {
    super(message);
    this.name = 'DriverDutyError';
  }
}

export function mapDriverDutyError(err: unknown): DriverDutyError {
  if (err instanceof DriverDutyError) return err;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('ls_taken') || lower.includes('already claimed') || lower.includes('duplicate')) {
    return new DriverDutyError('taken', 'Another ambulance unit just accepted this emergency request.');
  }
  if (lower.includes('ls_busy') || lower.includes('active emergency') || lower.includes('active trip')) {
    return new DriverDutyError('busy', 'Finish or reassign your active emergency before taking this action.');
  }
  if (lower.includes('ls_not_online') || lower.includes('must be online')) {
    return new DriverDutyError('not_online', 'Switch Online before accepting emergency requests.');
  }
  if (lower.includes('ls_no_hospital') || lower.includes('destination hospital')) {
    return new DriverDutyError('needs_hospital', 'Select a verified destination hospital before heading to hospital.');
  }
  if (
    lower.includes('ls_driver_suspended') ||
    lower.includes('ls_driver_not_verified') ||
    lower.includes('ls_ambulance_not_verified') ||
    lower.includes('suspended') ||
    lower.includes('verification')
  ) {
    return new DriverDutyError('ineligible', 'Your driver & ambulance verification must be approved and active.');
  }
  if (lower.includes('ls_conflict') || lower.includes('409')) {
    return new DriverDutyError('conflict', 'Emergency state changed on server. Refreshing latest status.');
  }
  if (lower.includes('ls_forbidden') || lower.includes('403') || lower.includes('401') || lower.includes('ls_unauthorized')) {
    return new DriverDutyError('forbidden', 'Not authorized for this emergency action.');
  }
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('timeout')) {
    return new DriverDutyError('network', 'Connection issue reaching LifeSaver servers. Check your network and retry.');
  }
  return new DriverDutyError('unknown', raw || 'Unable to complete emergency operation.');
}

function isApiTransportFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  // HTTP 4xx/5xx responses from FastAPI (`LifeSaver API 403:...`) are real server rejections — NEVER bypass!
  if (msg.startsWith('lifesaver api ')) return false;
  return msg.includes('network') || msg.includes('failed to fetch') || msg.includes('abort') || msg.includes('timeout');
}

async function runFastApiOrDirectSupabase<T>(
  apiFn: () => Promise<T>,
  supabaseFn: () => Promise<T>,
): Promise<T> {
  try {
    return await apiFn();
  } catch (err) {
    if (!supabase || !isApiTransportFailure(err)) {
      throw mapDriverDutyError(err);
    }
    try {
      return await supabaseFn();
    } catch (sbErr) {
      throw mapDriverDutyError(sbErr);
    }
  }
}

async function assertLiveEligibleDriver(userId: string): Promise<void> {
  const snap = await loadDriverEligibility(userId);
  if (!snap.isEligibleToGoOnline || !snap.driver) {
    throw new DriverDutyError(
      'ineligible',
      snap.reason || 'Only verified, non-suspended drivers may go online or accept emergency requests.',
    );
  }
}

export function isActiveDbTripStatus(status: DbTripStatus): boolean {
  return (
    status === 'accepted' ||
    status === 'en_route_pickup' ||
    status === 'arrived_pickup' ||
    status === 'patient_onboard' ||
    status === 'en_route_hospital' ||
    status === 'arrived_hospital'
  );
}

export function normalizeRpcTripRow(row: Record<string, unknown>): DriverTripSummary {
  const dbStatus = (String(row.trip_status ?? row.status ?? 'assigned') as DbTripStatus);
  return {
    trip_id: String(row.trip_id ?? row.id ?? ''),
    request_id: String(row.request_id ?? row.id ?? ''),
    reference: String(row.reference ?? 'LS-REQ'),
    emergency_type: String(row.emergency_type ?? 'other_medical') as DriverTripSummary['emergency_type'],
    priority: String(row.priority ?? 'medium') as DriverTripSummary['priority'],
    pickup_address: String(row.pickup_address ?? ''),
    latitude: typeof row.latitude === 'number' ? row.latitude : null,
    longitude: typeof row.longitude === 'number' ? row.longitude : null,
    request_status: String(row.request_status ?? 'submitted') as DriverTripSummary['request_status'],
    trip_status: dbStatus,
    driver_status: (row.driver_status
      ? String(row.driver_status)
      : (DB_TO_DRIVER_STATUS[dbStatus] ?? 'ACCEPTED')) as DriverEmergencyStatus,
    assignment_source: String(row.assignment_source ?? 'driver_claim') as 'dispatcher' | 'driver_claim',
    hospital_id: row.hospital_id ? String(row.hospital_id) : null,
    hospital_name: row.hospital_name ? String(row.hospital_name) : null,
    hospital_address: row.hospital_address ? String(row.hospital_address) : null,
    hospital_latitude: typeof row.hospital_latitude === 'number' ? row.hospital_latitude : null,
    hospital_longitude: typeof row.hospital_longitude === 'number' ? row.hospital_longitude : null,
    eta_minutes: typeof row.eta_minutes === 'number' ? row.eta_minutes : null,
    patient_name: row.patient_name ? String(row.patient_name) : null,
    patient_age: typeof row.patient_age === 'number' ? row.patient_age : null,
    contact_phone: row.contact_phone ? String(row.contact_phone) : null,
    notes: row.notes ? String(row.notes) : null,
    assigned_at: String(row.assigned_at ?? new Date().toISOString()),
    accepted_at: row.accepted_at ? String(row.accepted_at) : null,
    arrived_pickup_at: row.arrived_pickup_at ? String(row.arrived_pickup_at) : null,
    patient_onboard_at: row.patient_onboard_at ? String(row.patient_onboard_at) : null,
    en_route_hospital_at: row.en_route_hospital_at ? String(row.en_route_hospital_at) : null,
    arrived_hospital_at: row.arrived_hospital_at ? String(row.arrived_hospital_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    admission_status: row.admission_status ? (String(row.admission_status) as DriverTripSummary['admission_status']) : null,
  };
}

export function computeDriverUsageSummary(trips: readonly DriverTripSummary[]): DriverUsageSummary {
  const now = new Date();
  const isToday = (iso: string | null) => {
    if (!iso) return false;
    const d = new Date(iso);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  };

  const todaysTrips = trips.filter((t) => isToday(t.assigned_at) || isToday(t.completed_at));
  const completed = trips.filter((t) => t.trip_status === 'completed');
  const cancelled = trips.filter((t) => t.trip_status === 'cancelled' || t.trip_status === 'rejected');
  const acceptedCount = trips.filter((t) => t.accepted_at !== null || isActiveDbTripStatus(t.trip_status) || t.trip_status === 'completed').length;
  const decidedTotal = acceptedCount + trips.filter((t) => t.trip_status === 'rejected').length;

  let dutyMinutes = 0;
  for (const t of completed) {
    if (t.accepted_at && t.completed_at) {
      const diff = Math.max(1, Math.round((new Date(t.completed_at).getTime() - new Date(t.accepted_at).getTime()) / 60000));
      dutyMinutes += diff;
    }
  }

  return {
    todays_trips: todaysTrips.length,
    completed_trips: completed.length,
    cancelled_trips: cancelled.length,
    estimated_distance_km: Number((completed.length * 6.4).toFixed(1)),
    duty_minutes: dutyMinutes,
    acceptance_rate_pct: decidedTotal > 0 ? Math.round((acceptedCount / decidedTotal) * 100) : 100,
    earnings_display: '—',
  };
}

export async function toggleDriverAvailability(
  userId: string,
  isOnline: boolean,
  coords?: { latitude: number; longitude: number; source?: DriverLocationSource } | null,
): Promise<DriverProfile> {
  const locSource: DriverLocationSource = coords?.source === 'demo' ? 'demo' : 'gps';
  return runFastApiOrDirectSupabase(
    () =>
      driverApiClient.driverSetAvailability({
        is_online: isOnline,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        source: locSource,
      }),
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      if (isOnline) {
        await assertLiveEligibleDriver(userId);
      }
      if (coords) {
        const locRes = await supabase.rpc('driver_update_location', {
          p_lat: coords.latitude,
          p_lon: coords.longitude,
          p_source: locSource,
        });
        if (locRes.error) throw locRes.error;
      }
      const { data, error } = await supabase.rpc('driver_set_online', { p_online: isOnline });
      if (error) throw error;
      return data as DriverProfile;
    },
  );
}

export async function fetchDriverDashboardData(
  userId: string,
  driverCoords?: { latitude: number | null; longitude: number | null } | null,
): Promise<{ offers: DriverOffer[]; trips: DriverTripSummary[]; usage: DriverUsageSummary }> {
  const [offers, trips] = await Promise.all([
    runFastApiOrDirectSupabase(
      async () => {
        const res = await driverApiClient.driverListOffers();
        return res.offers ?? [];
      },
      async () => {
        if (!supabase) return [];
        await assertLiveEligibleDriver(userId);
        const [openRes, tripsRes] = await Promise.all([
          supabase.rpc('driver_list_open_requests'),
          supabase.rpc('driver_trips'),
        ]);
        if (openRes.error) throw openRes.error;
        const dLat = driverCoords?.latitude ?? null;
        const dLon = driverCoords?.longitude ?? null;
        const list: DriverOffer[] = [];
        const seen = new Set<string>();

        if (!tripsRes.error && Array.isArray(tripsRes.data)) {
          for (const raw of tripsRes.data as Record<string, unknown>[]) {
            if (raw.status !== 'assigned') continue;
            const eid = String(raw.request_id ?? '');
            if (!eid) continue;
            seen.add(eid);
            const rLat = typeof raw.latitude === 'number' ? raw.latitude : 0;
            const rLon = typeof raw.longitude === 'number' ? raw.longitude : 0;
            const dist = dLat !== null && dLon !== null ? Number(haversineDistanceKm(dLat, dLon, rLat, rLon).toFixed(1)) : 1.5;
            list.push({
              emergency_id: eid,
              trip_id: String(raw.trip_id ?? ''),
              reference: String(raw.reference ?? 'LS-REQ'),
              emergency_type: String(raw.emergency_type ?? 'other_medical') as DriverOffer['emergency_type'],
              priority: String(raw.priority ?? 'medium') as DriverOffer['priority'],
              pickup_address: String(raw.pickup_address ?? ''),
              latitude: rLat,
              longitude: rLon,
              distance_km: dist,
              eta_minutes: typeof raw.eta_minutes === 'number' ? raw.eta_minutes : estimateEtaMinutes(dist),
              expires_at: String(raw.assigned_at ?? new Date().toISOString()),
              offer_status: 'pending',
              assignment_source: 'dispatcher',
              suggested_hospital_name: raw.hospital_name ? String(raw.hospital_name) : null,
            });
          }
        }

        if (Array.isArray(openRes.data)) {
          for (const raw of openRes.data as Record<string, unknown>[]) {
            const eid = String(raw.id ?? '');
            if (!eid || seen.has(eid)) continue;
            seen.add(eid);
            const rLat = typeof raw.latitude === 'number' ? raw.latitude : 0;
            const rLon = typeof raw.longitude === 'number' ? raw.longitude : 0;
            const dist = dLat !== null && dLon !== null ? Number(haversineDistanceKm(dLat, dLon, rLat, rLon).toFixed(1)) : 2.0;
            list.push({
              emergency_id: eid,
              trip_id: null,
              reference: String(raw.reference ?? 'LS-REQ'),
              emergency_type: String(raw.emergency_type ?? 'other_medical') as DriverOffer['emergency_type'],
              priority: String(raw.priority ?? 'medium') as DriverOffer['priority'],
              pickup_address: String(raw.pickup_address ?? ''),
              latitude: rLat,
              longitude: rLon,
              distance_km: dist,
              eta_minutes: estimateEtaMinutes(dist),
              expires_at: String(raw.created_at ?? new Date().toISOString()),
              offer_status: 'pending',
              assignment_source: 'driver_claim',
              suggested_hospital_name: null,
            });
          }
        }
        return list;
      },
    ),
    runFastApiOrDirectSupabase(
      async () => {
        const res = await driverApiClient.driverListTrips();
        return (res.trips ?? []).map((t) => normalizeRpcTripRow(t as unknown as Record<string, unknown>));
      },
      async () => {
        if (!supabase) return [];
        const { data, error } = await supabase.rpc('driver_trips');
        if (error) throw error;
        const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
        const hospIds = Array.from(
          new Set(rows.map((r) => (r.hospital_id ? String(r.hospital_id) : '')).filter(Boolean)),
        );
        const hospMap = new Map<string, { address?: string | null; latitude?: number | null; longitude?: number | null }>();
        if (hospIds.length > 0) {
          const { data: hospRows } = await supabase
            .from('hospitals')
            .select('id,address,latitude,longitude')
            .in('id', hospIds);
          if (Array.isArray(hospRows)) {
            for (const h of hospRows as Record<string, unknown>[]) {
              if (h.id) {
                hospMap.set(String(h.id), {
                  address: h.address ? String(h.address) : null,
                  latitude: typeof h.latitude === 'number' ? h.latitude : null,
                  longitude: typeof h.longitude === 'number' ? h.longitude : null,
                });
              }
            }
          }
        }
        return rows.map((r) => {
          const h = r.hospital_id ? hospMap.get(String(r.hospital_id)) : undefined;
          return normalizeRpcTripRow(
            h
              ? {
                  ...r,
                  hospital_address: r.hospital_address ?? h.address ?? null,
                  hospital_latitude: r.hospital_latitude ?? h.latitude ?? null,
                  hospital_longitude: r.hospital_longitude ?? h.longitude ?? null,
                }
              : r,
          );
        });
      },
    ),
  ]);

  return { offers, trips, usage: computeDriverUsageSummary(trips) };
}

export function buildOfferExpiredNotice(): string {
  return 'Offer window elapsed without acceptance';
}

export function acceptEmergencyOffer(userId: string, offer: DriverOffer) {
  return respondToEmergencyOffer(userId, offer, true);
}

export function declineEmergencyOffer(userId: string, offer: DriverOffer, reason?: string) {
  return respondToEmergencyOffer(userId, offer, false, reason);
}

export async function respondToEmergencyOffer(
  userId: string,
  offer: DriverOffer,
  accept: boolean,
  reason?: string,
): Promise<{ claimed: boolean; emergencyId: string; tripId: string | null }> {
  return runFastApiOrDirectSupabase(
    async () => {
      const res = await driverApiClient.driverRespondEmergency(offer.emergency_id, {
        accept,
        reason: reason ?? null,
      });
      return {
        claimed: Boolean(res.claimed),
        emergencyId: offer.emergency_id,
        tripId: (res as unknown as { trip_id?: string | null }).trip_id ?? offer.trip_id ?? null,
      };
    },
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      if (accept) {
        await assertLiveEligibleDriver(userId);
        if (offer.trip_id) {
          const { data, error } = await supabase.rpc('driver_respond', {
            p_trip: offer.trip_id,
            p_accept: true,
            p_reason: reason ?? null,
          });
          if (error) throw error;
          const row = data as Record<string, unknown> | null;
          return { claimed: true, emergencyId: offer.emergency_id, tripId: String(row?.id ?? offer.trip_id) };
        }
        const { data, error } = await supabase.rpc('driver_claim_request', { p_request: offer.emergency_id });
        if (error) throw error;
        const row = data as Record<string, unknown> | null;
        return { claimed: true, emergencyId: offer.emergency_id, tripId: row?.id ? String(row.id) : null };
      }

      if (offer.trip_id) {
        const { error } = await supabase.rpc('driver_respond', {
          p_trip: offer.trip_id,
          p_accept: false,
          p_reason: reason ?? null,
        });
        if (error) throw error;
      }
      return { claimed: false, emergencyId: offer.emergency_id, tripId: offer.trip_id ?? null };
    },
  );
}

export async function progressActiveTrip(params: {
  userId: string;
  tripId: string;
  emergencyId: string;
  expectedDbStatus: DbTripStatus;
  nextDriverStatus: DriverEmergencyStatus;
  hospitalId?: string | null;
  etaMinutes?: number | null;
  reason?: string | null;
}): Promise<void> {
  const { userId, tripId, emergencyId, expectedDbStatus, nextDriverStatus, hospitalId, etaMinutes, reason } = params;
  await runFastApiOrDirectSupabase<void>(
    async () => {
      await driverApiClient.driverAdvanceStatus(emergencyId, {
        next_status: nextDriverStatus,
        hospital_id: hospitalId ?? null,
        eta_minutes: etaMinutes ?? null,
        reason: reason ?? null,
      });
    },
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      if (nextDriverStatus === 'CANCELLED') {
        const { error } = await supabase.rpc('driver_cancel_trip_reassign', {
          p_trip: tripId,
          p_reason: reason ?? 'Driver requested reassignment',
        });
        if (error) throw error;
        return;
      }

      await assertLiveEligibleDriver(userId);

      if (hospitalId) {
        const destRes = await supabase.rpc('driver_set_destination', {
          p_trip: tripId,
          p_hospital: hospitalId,
          p_eta: etaMinutes ?? null,
        });
        if (destRes.error) throw destRes.error;
      }

      const nextDb = DRIVER_TO_DB_STATUS[nextDriverStatus];
      if (!nextDb) {
        throw new DriverDutyError('conflict', `Unsupported transition: ${nextDriverStatus}`);
      }
      const advRes = await supabase.rpc('driver_advance_trip', {
        p_trip: tripId,
        p_expected: expectedDbStatus,
        p_next: nextDb,
      });
      if (advRes.error) throw advRes.error;
    },
  );
}

export async function assignTripHospitalDestination(params: {
  tripId: string;
  hospitalId: string;
  etaMinutes?: number | null;
}): Promise<void> {
  if (!supabase) throw new DriverDutyError('network', 'Supabase not configured');
  const { error } = await supabase.rpc('driver_set_destination', {
    p_trip: params.tripId,
    p_hospital: params.hospitalId,
    p_eta: params.etaMinutes ?? null,
  });
  if (error) throw mapDriverDutyError(error);
}

export async function transmitDriverLocation(params: {
  userId?: string;
  emergencyId: string | null;
  tripId: string | null;
  latitude: number;
  longitude: number;
  source: DriverLocationSource;
  heading?: number | null;
  speedKmh?: number | null;
}): Promise<{ recordedAt: string }> {
  const { userId, emergencyId, tripId, latitude, longitude, source, heading, speedKmh } = params;
  const recordedAt = new Date().toISOString();
  return runFastApiOrDirectSupabase(
    async () => {
      if (!emergencyId) {
        await driverApiClient.driverSetAvailability({ is_online: true, latitude, longitude, source });
        return { recordedAt };
      }
      const res = await driverApiClient.pushDriverLocation({
        emergency_id: emergencyId,
        driver_id: userId ?? 'self',
        latitude,
        longitude,
        heading: heading ?? null,
        speed_kmh: speedKmh ?? null,
        source,
        recorded_at: recordedAt,
      });
      return { recordedAt: res.recorded_at };
    },
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      if (tripId) {
        // Prefer Migration 004 breadcrumb + driver update; fall back cleanly to 003 driver_update_location
        const recRes = await supabase.rpc('record_trip_location', {
          p_trip: tripId,
          p_lat: latitude,
          p_lon: longitude,
          p_source: source,
          p_heading: heading ?? null,
          p_speed_kmh: speedKmh ?? null,
        });
        if (!recRes.error) {
          return { recordedAt: new Date().toISOString() };
        }
      }
      const { error } = await supabase.rpc('driver_update_location', {
        p_lat: latitude,
        p_lon: longitude,
        p_source: source,
      });
      if (error) throw error;
      return { recordedAt: new Date().toISOString() };
    },
  );
}

export async function fetchVerifiedHospitalChoices(): Promise<HospitalChoiceItem[]> {
  return runFastApiOrDirectSupabase(
    async () => {
      const res = await driverApiClient.listHospitalChoices();
      return (res.hospitals ?? []).filter((h) => !h.verification_status || h.verification_status === 'verified');
    },
    async () => {
      if (!supabase) return [];
      const [hospRes, availRes, capRes] = await Promise.all([
        supabase
          .from('hospitals')
          .select('id,name,address,city,phone,latitude,longitude,operating_hours,verification_status,is_accepting_emergencies')
          .eq('verification_status', 'verified')
          .order('name'),
        supabase.rpc('list_hospital_public_availability'),
        supabase
          .from('hospital_capacity')
          .select('hospital_id,general_available,emergency_available,icu_available,isolation_available,pediatric_available,updated_at'),
      ]);
      if (hospRes.error) throw hospRes.error;
      const availMap = new Map<string, PublicHospitalAvailability>();
      if (!availRes.error && Array.isArray(availRes.data)) {
        for (const item of availRes.data as PublicHospitalAvailability[]) {
          availMap.set(item.hospital_id, item);
        }
      }
      const capMap = new Map<string, Record<string, unknown>>();
      if (!capRes.error && Array.isArray(capRes.data)) {
        for (const row of capRes.data as Record<string, unknown>[]) {
          capMap.set(String(row.hospital_id ?? ''), row);
        }
      }
      return ((hospRes.data ?? []) as Record<string, unknown>[]).map((h) => {
        const hid = String(h.id ?? '');
        const pub = availMap.get(hid);
        const cap = capMap.get(hid);
        const genAv = Number(cap?.general_available ?? 0);
        const erAv = Number(cap?.emergency_available ?? 0);
        const icuAv = Number(cap?.icu_available ?? 0);
        const totalAv = genAv + erAv + icuAv + Number(cap?.isolation_available ?? 0) + Number(cap?.pediatric_available ?? 0);
        return {
          hospital_id: hid,
          name: String(h.name ?? 'Verified Hospital'),
          address: String(h.address ?? ''),
          city: h.city ? String(h.city) : null,
          phone: h.phone ? String(h.phone) : null,
          latitude: typeof h.latitude === 'number' ? h.latitude : null,
          longitude: typeof h.longitude === 'number' ? h.longitude : null,
          operating_hours: h.operating_hours ? String(h.operating_hours) : '24x7',
          verification_status: String(h.verification_status ?? 'verified') as HospitalChoiceItem['verification_status'],
          is_accepting_emergencies: Boolean(h.is_accepting_emergencies),
          is_readiness_confirmed: pub?.is_readiness_confirmed ?? false,
          acceptance_status: pub?.acceptance_status ?? 'unconfirmed',
          ed_available: pub?.ed_available ?? false,
          icu_ready: pub?.icu_ready ?? false,
          oxygen_ready: pub?.oxygen_ready ?? false,
          equipment_ready: pub?.equipment_ready ?? false,
          temporary_overload: pub?.temporary_overload ?? false,
          readiness_updated_at: pub?.readiness_updated_at ?? null,
          capacity_updated_at: cap?.updated_at ? String(cap.updated_at) : null,
          general_available: genAv,
          emergency_available: erAv,
          icu_available: icuAv,
          total_available_beds: totalAv,
          available_equipment_categories: pub?.available_equipment_categories ?? [],
          available_equipment: [],
          specialists: [],
        };
      });
    },
  );
}

export async function fetchDriverNotifications(userId: string): Promise<DriverNotificationRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw mapDriverDutyError(error);
  return (data ?? []) as DriverNotificationRow[];
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId);
  if (error) throw mapDriverDutyError(error);
}

/**
 * Submits pre-shift ambulance equipment readiness via FastAPI `POST /api/v1/driver/equipment-check`,
 * falling back only on transport failure to RLS-authorized `ambulance_equipment_checks` insert.
 */
export async function submitEquipmentCheck(
  userId: string,
  payload: EquipmentChecklistPayload,
  ambulanceId?: string | null,
): Promise<EquipmentChecklistRecord> {
  const cleanPayload: EquipmentChecklistPayload = {
    oxygen_ready: Boolean(payload.oxygen_ready),
    defibrillator_ready: Boolean(payload.defibrillator_ready),
    stretcher_ready: Boolean(payload.stretcher_ready),
    first_aid_ready: Boolean(payload.first_aid_ready),
    suction_ready: Boolean(payload.suction_ready),
    monitor_ready: Boolean(payload.monitor_ready),
    notes: payload.notes?.trim() ? payload.notes.trim().slice(0, 300) : null,
  };

  return runFastApiOrDirectSupabase(
    () => driverApiClient.driverSubmitEquipmentCheck(cleanPayload),
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      await assertLiveEligibleDriver(userId);
      const { data, error } = await supabase
        .from('ambulance_equipment_checks')
        .insert({
          driver_id: userId,
          ambulance_id: ambulanceId ?? null,
          ...cleanPayload,
        })
        .select('id,driver_id,oxygen_ready,defibrillator_ready,stretcher_ready,first_aid_ready,suction_ready,monitor_ready,notes,checked_at')
        .single();
      if (error) throw error;
      return data as EquipmentChecklistRecord;
    },
  );
}

export async function fetchRecentEquipmentChecks(userId: string): Promise<EquipmentChecklistRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('ambulance_equipment_checks')
    .select('id,driver_id,oxygen_ready,defibrillator_ready,stretcher_ready,first_aid_ready,suction_ready,monitor_ready,notes,checked_at')
    .eq('driver_id', userId)
    .order('checked_at', { ascending: false })
    .limit(5);
  if (error) throw mapDriverDutyError(error);
  return (data ?? []) as EquipmentChecklistRecord[];
}

/**
 * Reports an ambulance maintenance or medical-gear defect via FastAPI `POST /api/v1/driver/vehicle-issues`,
 * falling back only on transport failure to RLS-authorized `vehicle_issue_reports` insert.
 */
export async function reportVehicleIssue(
  userId: string,
  payload: VehicleIssuePayload,
  ambulanceId?: string | null,
): Promise<VehicleIssueRecord> {
  const cleanDesc = payload.description.trim();
  if (cleanDesc.length < 5 || cleanDesc.length > 500) {
    throw new DriverDutyError('unknown', 'Issue description must be between 5 and 500 characters.');
  }
  const cleanPayload: VehicleIssuePayload = {
    category: payload.category,
    severity: payload.severity,
    description: cleanDesc,
  };

  return runFastApiOrDirectSupabase(
    () => driverApiClient.driverReportIssue(cleanPayload),
    async () => {
      if (!supabase) throw new Error('Supabase not configured');
      await assertLiveEligibleDriver(userId);
      const { data, error } = await supabase
        .from('vehicle_issue_reports')
        .insert({
          driver_id: userId,
          ambulance_id: ambulanceId ?? null,
          ...cleanPayload,
        })
        .select('id,driver_id,category,severity,description,status,created_at')
        .single();
      if (error) throw error;
      return data as VehicleIssueRecord;
    },
  );
}

export async function fetchRecentVehicleIssues(userId: string): Promise<VehicleIssueRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('vehicle_issue_reports')
    .select('id,driver_id,category,severity,description,status,created_at')
    .eq('driver_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);
  if (error) throw mapDriverDutyError(error);
  return (data ?? []) as VehicleIssueRecord[];
}

export interface DriverNotificationPrefs {
  trip_updates: boolean;
  emergency_alerts: boolean;
}

export async function fetchDriverNotificationPreferences(userId: string): Promise<DriverNotificationPrefs> {
  if (!supabase) return { trip_updates: true, emergency_alerts: true };
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('trip_updates,emergency_alerts')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw mapDriverDutyError(error);
  if (!data) return { trip_updates: true, emergency_alerts: true };
  return {
    trip_updates: Boolean(data.trip_updates),
    emergency_alerts: Boolean(data.emergency_alerts),
  };
}

export async function saveDriverNotificationPreferences(
  userId: string,
  prefs: DriverNotificationPrefs,
): Promise<DriverNotificationPrefs> {
  if (!supabase) throw new DriverDutyError('network', 'Supabase not configured.');
  const payload = {
    user_id: userId,
    trip_updates: Boolean(prefs.trip_updates),
    emergency_alerts: Boolean(prefs.emergency_alerts),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from('notification_preferences')
    .upsert(payload, { onConflict: 'user_id' })
    .select('trip_updates,emergency_alerts')
    .single();
  if (error) throw mapDriverDutyError(error);
  return {
    trip_updates: Boolean(data?.trip_updates ?? prefs.trip_updates),
    emergency_alerts: Boolean(data?.emergency_alerts ?? prefs.emergency_alerts),
  };
}
