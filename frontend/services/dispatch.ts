import { db, rpc, run } from './db';
import type { EmergencyRequest } from './emergency';
import type { DriverRow } from './driver';
import type { AdmissionStatus, TripStatus } from '@/utils/trip';

/** Dispatcher (and admin) data access. RLS lets only dispatcher/admin roles read all requests, the driver roster and all trips. */

export interface TripRow {
  id: string;
  request_id: string;
  driver_id: string;
  hospital_id: string | null;
  status: TripStatus;
  assignment_source: 'dispatcher' | 'driver_claim';
  admission_status: AdmissionStatus | null;
  eta_minutes: number | null;
  reject_reason: string | null;
  assigned_at: string;
  accepted_at: string | null;
  completed_at: string | null;
}

export async function listAllRequests(): Promise<EmergencyRequest[]> {
  return (await run<EmergencyRequest[]>(db().from('emergency_requests').select('*').order('created_at', { ascending: false }).limit(100))) ?? [];
}
export async function listAllTrips(): Promise<TripRow[]> {
  return (await run<TripRow[]>(db().from('trips').select('*').order('created_at', { ascending: false }).limit(200))) ?? [];
}
export async function listRoster(): Promise<DriverRow[]> {
  return (await run<DriverRow[]>(db().from('drivers').select('*').order('full_name'))) ?? [];
}

export const assignDriver = (requestId: string, driverId: string, hospitalId: string | null, etaMinutes: number | null) =>
  rpc<{ id: string }>('dispatcher_assign', { p_request: requestId, p_driver: driverId, p_hospital: hospitalId, p_eta: etaMinutes });
