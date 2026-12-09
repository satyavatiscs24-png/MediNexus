import { config } from './config';
import { db, rpc, run } from './db';
import { supabase } from './supabase';
import { OpsError, OPS_MESSAGES } from './opsErrors';
import type { AdmissionStatus, AmbulanceType, CapacityNumbers, CapacitySource, Priority, TripStatus } from '@/utils/trip';
import type { EmergencyType } from '@/utils/emergency';
import {
  DEMO_HOSPITALS,
  searchNearbySuitableHospitals,
  type HospitalDirectoryEquipment,
  type HospitalDirectoryItem,
  type HospitalDirectorySpecialist,
  type HospitalWithDistance,
  type NearbyHospitalTierResult,
} from '@/utils/hospitals';
import type { LatLng } from '@/utils/tracking';

/** Hospital data access (migrations 003-005). */

export interface Hospital {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude?: number | null;
  longitude?: number | null;
  is_demo: boolean;
}

export interface StaffRow {
  user_id: string;
  hospital_id: string;
  full_name: string;
  mobile: string;
  designation: string;
  department: string | null;
}

export interface Capacity extends CapacityNumbers {
  hospital_id: string;
  trauma_available: boolean;
  trauma_notes: string | null;
  data_source: CapacitySource;
  updated_at: string | null;
  updated_by: string | null;
}

export interface Incoming {
  trip_id: string;
  request_id: string;
  reference: string;
  emergency_type: EmergencyType;
  priority: Priority;
  patient_name: string;
  patient_age: number | null;
  notes: string | null;
  driver_name: string;
  ambulance_registration: string;
  ambulance_type: AmbulanceType;
  trip_status: TripStatus;
  admission_status: AdmissionStatus;
  eta_minutes: number | null;
  hospital_notified_at: string;
  hospital_ack_at: string | null;
  arrived_hospital_at: string | null;
  admitted_at: string | null;
  admission_completed_at: string | null;
  cancelled_at: string | null;
}

interface RpcHospitalRow {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  trauma_level: string | null;
  specialties: string[] | null;
  is_demo: boolean;
  general_total: number;
  general_available: number;
  emergency_total: number;
  emergency_available_beds: number;
  icu_total: number;
  icu_available: number;
  trauma_available: boolean;
  trauma_notes: string | null;
  data_source: CapacitySource;
  updated_at: string | null;
}

export async function listHospitals(): Promise<Hospital[]> {
  return (await run<Hospital[]>(db().from('hospitals').select('id,name,address,city,phone,latitude,longitude,is_demo').order('name'))) ?? [];
}

interface ApiPublicHospitalRow {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  operating_hours?: string | null;
  trauma_level?: string | null;
  specialties?: string[];
  is_demo?: boolean;
  is_accepting_emergencies?: boolean;
  general_total?: number;
  general_available?: number;
  emergency_total?: number;
  emergency_available?: number;
  icu_total?: number;
  icu_available?: number;
  isolation_total?: number;
  isolation_available?: number;
  pediatric_total?: number;
  pediatric_available?: number;
  total_available_beds?: number;
  trauma_available?: boolean;
  trauma_notes?: string | null;
  data_source?: CapacitySource;
  capacity_updated_at?: string | null;
  is_readiness_confirmed?: boolean;
  acceptance_status?: 'unconfirmed' | 'accepting' | 'limited' | 'diverting';
  doctors_available?: number;
  nurses_available?: number;
  ed_available?: boolean;
  icu_ready?: boolean;
  oxygen_ready?: boolean;
  equipment_ready?: boolean;
  temporary_overload?: boolean;
  readiness_updated_at?: string | null;
  equipment?: HospitalDirectoryEquipment[];
  specialists?: HospitalDirectorySpecialist[];
  updated_at?: string | null;
}

/**
 * Loads strictly verified hospitals with live beds, readiness, operational equipment, and specialists.
 * Prefers FastAPI `/api/v1/public/hospitals` (full multi-table aggregate) and falls back to direct
 * Supabase queries filtered strictly to `verification_status = 'verified'`.
 */
export async function listHospitalDirectory(): Promise<{
  items: HospitalDirectoryItem[];
  source: 'supabase' | 'demo_fallback';
}> {
  // 1. Try shared FastAPI directory first so equipment & specialist availability propagate cleanly
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(`${config.apiUrl.replace(/\/+$/, '')}/api/v1/public/hospitals`, {
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (resp.ok) {
      const json = (await resp.json()) as { hospitals?: ApiPublicHospitalRow[] };
      if (Array.isArray(json.hospitals) && json.hospitals.length > 0) {
        const items: HospitalDirectoryItem[] = json.hospitals.map((r) => ({
          id: r.id,
          name: r.name,
          address: r.address,
          city: r.city,
          phone: r.phone,
          latitude: r.latitude,
          longitude: r.longitude,
          operatingHours: r.operating_hours ?? '24x7',
          traumaLevel: r.trauma_level ?? null,
          specialties: Array.isArray(r.specialties) ? r.specialties : [],
          isDemo: Boolean(r.is_demo),
          isAcceptingEmergencies: Boolean(r.is_accepting_emergencies),
          generalTotal: Number(r.general_total ?? 0),
          generalAvailable: Number(r.general_available ?? 0),
          emergencyTotal: Number(r.emergency_total ?? 0),
          emergencyAvailable: Number(r.emergency_available ?? 0),
          icuTotal: Number(r.icu_total ?? 0),
          icuAvailable: Number(r.icu_available ?? 0),
          isolationTotal: Number(r.isolation_total ?? 0),
          isolationAvailable: Number(r.isolation_available ?? 0),
          pediatricTotal: Number(r.pediatric_total ?? 0),
          pediatricAvailable: Number(r.pediatric_available ?? 0),
          totalAvailableBeds:
            typeof r.total_available_beds === 'number'
              ? r.total_available_beds
              : Number(r.general_available ?? 0) + Number(r.emergency_available ?? 0) + Number(r.icu_available ?? 0),
          traumaAvailable: Boolean(r.trauma_available),
          traumaNotes: r.trauma_notes ?? null,
          dataSource: r.data_source ?? 'manual_demo',
          updatedAt: r.updated_at ?? r.capacity_updated_at ?? null,
          isReadinessConfirmed: Boolean(r.is_readiness_confirmed),
          acceptanceStatus: r.acceptance_status ?? 'unconfirmed',
          edAvailable: r.ed_available,
          doctorsAvailable: Number(r.doctors_available ?? 0),
          nursesAvailable: Number(r.nurses_available ?? 0),
          icuReady: Boolean(r.icu_ready),
          oxygenReady: Boolean(r.oxygen_ready),
          equipmentReady: Boolean(r.equipment_ready),
          temporaryOverload: Boolean(r.temporary_overload),
          readinessUpdatedAt: r.readiness_updated_at ?? null,
          equipment: Array.isArray(r.equipment) ? r.equipment : [],
          specialists: Array.isArray(r.specialists) ? r.specialists : [],
        }));
        return { items, source: 'supabase' };
      }
    }
  } catch {
    // Fall back cleanly to direct Supabase client queries below
  }

  if (!supabase) return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };

  try {
    // Direct verified-only Supabase query (never exposes unverified or rejected hospitals)
    const { data: hospitals, error: hErr } = await supabase
      .from('hospitals')
      .select('id,name,address,city,phone,latitude,longitude,operating_hours,trauma_level,specialties,verification_status,is_accepting_emergencies,is_demo')
      .eq('verification_status', 'verified')
      .order('name');
    if (hErr || !hospitals || hospitals.length === 0) {
      return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };
    }

    const [capRes, availRes, specRes] = await Promise.all([
      supabase.from('hospital_capacity').select('*'),
      supabase.rpc('list_hospital_public_availability'),
      supabase.from('hospital_specialists').select('*'),
    ]);
    const capMap = new Map<string, Record<string, unknown>>();
    for (const c of (capRes.data ?? []) as Record<string, unknown>[]) capMap.set(String(c.hospital_id), c);
    const availMap = new Map<string, Record<string, unknown>>();
    for (const a of (Array.isArray(availRes.data) ? availRes.data : []) as Record<string, unknown>[]) {
      availMap.set(String(a.hospital_id), a);
    }
    const specMap = new Map<string, HospitalDirectorySpecialist[]>();
    if (!specRes.error && Array.isArray(specRes.data)) {
      for (const s of specRes.data as (HospitalDirectorySpecialist & { hospital_id: string })[]) {
        const list = specMap.get(s.hospital_id) ?? [];
        list.push(s);
        specMap.set(s.hospital_id, list);
      }
    }

    const items: HospitalDirectoryItem[] = (hospitals as Record<string, unknown>[]).map((h) => {
      const hid = String(h.id);
      const c = capMap.get(hid);
      const av = availMap.get(hid);
      const eqCats = Array.isArray(av?.available_equipment_categories) ? (av.available_equipment_categories as string[]) : [];
      const genAv = Number(c?.general_available ?? 0);
      const erAv = Number(c?.emergency_available ?? 0);
      const icuAv = Number(c?.icu_available ?? 0);
      const isoAv = Number(c?.isolation_available ?? 0);
      const pedAv = Number(c?.pediatric_available ?? 0);
      return {
        id: hid,
        name: String(h.name),
        address: String(h.address ?? ''),
        city: h.city ? String(h.city) : null,
        phone: h.phone ? String(h.phone) : null,
        latitude: typeof h.latitude === 'number' ? h.latitude : null,
        longitude: typeof h.longitude === 'number' ? h.longitude : null,
        operatingHours: h.operating_hours ? String(h.operating_hours) : '24x7',
        traumaLevel: h.trauma_level ? String(h.trauma_level) : c?.trauma_available ? 'Trauma Ready (Demo)' : null,
        specialties: Array.isArray(h.specialties) ? (h.specialties as string[]) : ['Emergency'],
        isDemo: Boolean(h.is_demo),
        isAcceptingEmergencies: Boolean(h.is_accepting_emergencies),
        generalTotal: Number(c?.general_total ?? 0),
        generalAvailable: genAv,
        emergencyTotal: Number(c?.emergency_total ?? 0),
        emergencyAvailable: erAv,
        icuTotal: Number(c?.icu_total ?? 0),
        icuAvailable: icuAv,
        isolationTotal: Number(c?.isolation_total ?? 0),
        isolationAvailable: isoAv,
        pediatricTotal: Number(c?.pediatric_total ?? 0),
        pediatricAvailable: pedAv,
        totalAvailableBeds: genAv + erAv + icuAv + isoAv + pedAv,
        traumaAvailable: Boolean(c?.trauma_available),
        traumaNotes: c?.trauma_notes ? String(c.trauma_notes) : null,
        dataSource: (c?.data_source as CapacitySource) ?? 'manual_demo',
        updatedAt: (av?.readiness_updated_at as string) || (c?.updated_at as string) || null,
        isReadinessConfirmed: Boolean(av?.is_readiness_confirmed),
        acceptanceStatus: (av?.acceptance_status as HospitalDirectoryItem['acceptanceStatus']) ?? 'unconfirmed',
        icuReady: Boolean(av?.icu_ready),
        oxygenReady: Boolean(av?.oxygen_ready),
        equipmentReady: Boolean(av?.equipment_ready),
        temporaryOverload: Boolean(av?.temporary_overload),
        readinessUpdatedAt: (av?.readiness_updated_at as string) ?? null,
        equipment: eqCats.map((cat) => ({
          id: `${hid}-${cat}`,
          name: cat.replace(/_/g, ' '),
          category: cat,
          total_qty: 1,
          available_qty: 1,
          status: 'available',
        })),
        specialists: specMap.get(hid) ?? [],
      };
    });
    return { items, source: 'supabase' };
  } catch {
    return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };
  }
}

export function subscribeToHospitalDirectoryUpdates(onUpdate: () => void): () => void {
  if (!supabase) return () => {};
  const channel = supabase
    .channel('citizen-hospital-directory-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hospital_capacity' }, onUpdate)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hospital_readiness' }, onUpdate)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hospital_equipment' }, onUpdate)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hospital_specialists' }, onUpdate)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'hospitals' }, onUpdate)
    .subscribe();
  return () => {
    void supabase?.removeChannel(channel);
  };
}

export async function getHospitalDirectoryItem(idOrSlug: string): Promise<{
  item: HospitalDirectoryItem | null;
  source: 'supabase' | 'demo_fallback';
}> {
  const { items, source } = await listHospitalDirectory();
  const normalized = idOrSlug.toLowerCase();
  const match =
    items.find((h) => h.id === idOrSlug) ??
    items.find((h) => h.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').includes(normalized)) ??
    null;
  return { item: match, source };
}

interface ApiNearbyHospitalsResponse {
  radius_meters: 500 | 1000 | 2000;
  radius_label: '500 m' | '1 km' | '2 km';
  expanded: boolean;
  fallback_required: boolean;
  message: string;
  hospitals?: (ApiPublicHospitalRow & { distance_meters?: number })[];
}

export async function fetchNearbySuitableHospitals(
  origin: LatLng | null,
  emergencyType: EmergencyType | null,
): Promise<NearbyHospitalTierResult> {
  const etype = emergencyType ?? 'other_medical';
  if (!origin) {
    return searchNearbySuitableHospitals([], null, etype);
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const params = new URLSearchParams({
      latitude: String(origin.latitude),
      longitude: String(origin.longitude),
      emergency_type: etype,
    });
    const resp = await fetch(`${config.apiUrl.replace(/\/+$/, '')}/api/v1/hospitals/nearby?${params.toString()}`, {
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (resp.ok) {
      const json = (await resp.json()) as ApiNearbyHospitalsResponse;
      const mapped: HospitalWithDistance[] = (json.hospitals ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        address: r.address,
        city: r.city,
        phone: r.phone,
        latitude: r.latitude,
        longitude: r.longitude,
        operatingHours: r.operating_hours ?? '24x7',
        traumaLevel: r.trauma_level ?? null,
        specialties: Array.isArray(r.specialties) ? r.specialties : [],
        isDemo: Boolean(r.is_demo),
        isAcceptingEmergencies: Boolean(r.is_accepting_emergencies),
        generalTotal: Number(r.general_total ?? 0),
        generalAvailable: Number(r.general_available ?? 0),
        emergencyTotal: Number(r.emergency_total ?? 0),
        emergencyAvailable: Number(r.emergency_available ?? 0),
        icuTotal: Number(r.icu_total ?? 0),
        icuAvailable: Number(r.icu_available ?? 0),
        isolationTotal: Number(r.isolation_total ?? 0),
        isolationAvailable: Number(r.isolation_available ?? 0),
        pediatricTotal: Number(r.pediatric_total ?? 0),
        pediatricAvailable: Number(r.pediatric_available ?? 0),
        totalAvailableBeds:
          typeof r.total_available_beds === 'number'
            ? r.total_available_beds
            : Number(r.general_available ?? 0) + Number(r.emergency_available ?? 0) + Number(r.icu_available ?? 0),
        traumaAvailable: Boolean(r.trauma_available),
        traumaNotes: r.trauma_notes ?? null,
        dataSource: r.data_source ?? 'manual_demo',
        updatedAt: r.updated_at ?? r.capacity_updated_at ?? null,
        isReadinessConfirmed: Boolean(r.is_readiness_confirmed),
        acceptanceStatus: r.acceptance_status ?? 'unconfirmed',
        edAvailable: r.ed_available,
        doctorsAvailable: Number(r.doctors_available ?? 0),
        nursesAvailable: Number(r.nurses_available ?? 0),
        icuReady: Boolean(r.icu_ready),
        oxygenReady: Boolean(r.oxygen_ready),
        equipmentReady: Boolean(r.equipment_ready),
        temporaryOverload: Boolean(r.temporary_overload),
        readinessUpdatedAt: r.readiness_updated_at ?? null,
        equipment: Array.isArray(r.equipment) ? r.equipment : [],
        specialists: Array.isArray(r.specialists) ? r.specialists : [],
        distanceMeters: typeof r.distance_meters === 'number' ? Math.round(r.distance_meters) : null,
      }));
      return {
        radiusMeters: json.radius_meters,
        radiusLabel: json.radius_label,
        expanded: Boolean(json.expanded),
        hospitals: mapped.filter((h) => h.distanceMeters == null || h.distanceMeters <= 2000),
        fallbackRequired: Boolean(json.fallback_required),
        message: json.message,
      };
    }
  } catch {
    // Fall back to Supabase directory + client-side 500 m -> 1 km -> 2 km search
  }

  const { items } = await listHospitalDirectory();
  return searchNearbySuitableHospitals(items, origin, etype);
}

export const fetchMyStaff = (userId: string) =>
  run<StaffRow>(db().from('hospital_staff').select('*').eq('user_id', userId).maybeSingle());

export const fetchCapacity = (hospitalId: string) =>
  run<Capacity>(db().from('hospital_capacity').select('*').eq('hospital_id', hospitalId).maybeSingle());

export interface CapacityUpdate extends CapacityNumbers {
  trauma_available: boolean;
  trauma_notes: string | null;
}

export async function updateCapacity(hospitalId: string, v: CapacityUpdate): Promise<Capacity> {
  const row = await run<Capacity[]>(db().from('hospital_capacity').update(v).eq('hospital_id', hospitalId).select('*'));
  if (!row || row.length === 0) {
    throw new OpsError('forbidden', OPS_MESSAGES.forbidden);
  }
  return row[0];
}

export async function listIncoming(): Promise<Incoming[]> {
  return (await rpc<Incoming[] | null>('hospital_trips')) ?? [];
}

export const acknowledge = (tripId: string) => rpc<{ id: string }>('hospital_acknowledge', { p_trip: tripId });

export const advanceAdmission = (tripId: string, expected: AdmissionStatus, next: AdmissionStatus) =>
  rpc<{ id: string }>('hospital_advance_admission', { p_trip: tripId, p_expected: expected, p_next: next });
