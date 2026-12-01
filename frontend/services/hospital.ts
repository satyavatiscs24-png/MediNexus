import { db, rpc, run } from './db';
import { supabase } from './supabase';
import { OpsError, OPS_MESSAGES } from './opsErrors';
import type { AdmissionStatus, AmbulanceType, CapacityNumbers, CapacitySource, Priority, TripStatus } from '@/utils/trip';
import type { EmergencyType } from '@/utils/emergency';
import { DEMO_HOSPITALS, type HospitalDirectoryItem } from '@/utils/hospitals';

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

/**
 * Loads hospitals joined with live bed capacity from Supabase (migration 005 RPC or 003 tables).
 * Gracefully falls back to DEMO_HOSPITALS when unauthenticated or when public.hospitals is empty.
 */
export async function listHospitalDirectory(): Promise<{
  items: HospitalDirectoryItem[];
  source: 'supabase' | 'demo_fallback';
}> {
  if (!supabase) return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };

  try {
    const { data: rpcRows, error: rpcErr } = await supabase.rpc('list_hospitals_directory');
    if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0) {
      const items: HospitalDirectoryItem[] = (rpcRows as RpcHospitalRow[]).map((r) => ({
        id: r.id,
        name: r.name,
        address: r.address,
        city: r.city,
        phone: r.phone,
        latitude: r.latitude,
        longitude: r.longitude,
        traumaLevel: r.trauma_level,
        specialties: Array.isArray(r.specialties) ? r.specialties : [],
        isDemo: r.is_demo,
        generalTotal: r.general_total ?? 0,
        generalAvailable: r.general_available ?? 0,
        emergencyTotal: r.emergency_total ?? 0,
        emergencyAvailable: r.emergency_available_beds ?? 0,
        icuTotal: r.icu_total ?? 0,
        icuAvailable: r.icu_available ?? 0,
        traumaAvailable: Boolean(r.trauma_available),
        traumaNotes: r.trauma_notes ?? null,
        dataSource: r.data_source ?? 'manual_demo',
        updatedAt: r.updated_at ?? null,
      }));
      return { items, source: 'supabase' };
    }

    // Fallback to Phase 6-7 tables if migration 005 RPC is not installed yet.
    const { data: hospitals, error: hErr } = await supabase
      .from('hospitals')
      .select('id,name,address,city,phone,latitude,longitude,is_demo')
      .order('name');
    if (hErr || !hospitals || hospitals.length === 0) {
      return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };
    }

    const { data: caps } = await supabase.from('hospital_capacity').select('*');
    const capMap = new Map<string, Capacity>();
    for (const c of (caps ?? []) as Capacity[]) capMap.set(c.hospital_id, c);

    const items: HospitalDirectoryItem[] = (hospitals as Hospital[]).map((h) => {
      const c = capMap.get(h.id);
      return {
        id: h.id,
        name: h.name,
        address: h.address,
        city: h.city,
        phone: h.phone,
        latitude: h.latitude ?? null,
        longitude: h.longitude ?? null,
        traumaLevel: c?.trauma_available ? 'Trauma Ready (Demo)' : null,
        specialties: c?.trauma_available ? ['Emergency', 'Trauma'] : ['Emergency'],
        isDemo: h.is_demo,
        generalTotal: c?.general_total ?? 0,
        generalAvailable: c?.general_available ?? 0,
        emergencyTotal: c?.emergency_total ?? 0,
        emergencyAvailable: c?.emergency_available ?? 0,
        icuTotal: c?.icu_total ?? 0,
        icuAvailable: c?.icu_available ?? 0,
        traumaAvailable: Boolean(c?.trauma_available),
        traumaNotes: c?.trauma_notes ?? null,
        dataSource: c?.data_source ?? 'manual_demo',
        updatedAt: c?.updated_at ?? null,
      };
    });
    return { items, source: 'supabase' };
  } catch {
    return { items: [...DEMO_HOSPITALS], source: 'demo_fallback' };
  }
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
