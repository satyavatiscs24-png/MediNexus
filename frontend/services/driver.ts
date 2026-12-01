import { db, rpc, run } from './db';
import type { AmbulanceType, AdmissionStatus, Priority, TripStatus, DriverLocationSource } from '@/utils/trip';
import type { EmergencyType, RequestStatus } from '@/utils/emergency';

/**
 * Driver data access (migration 003). Reads go through RLS or limited-column functions; every change goes through a
 * database function that checks the caller, the expected status and the allowed next step.
 * When the FastAPI backend arrives (Phase 13), only the services change.
 */

export interface DriverRow {
  user_id: string;
  full_name: string;
  mobile: string;
  licence_number: string;
  ambulance_registration: string;
  ambulance_type: AmbulanceType;
  is_online: boolean;
  latitude: number | null;
  longitude: number | null;
  location_source: DriverLocationSource | null;
  location_updated_at: string | null;
  approved_at: string;
}

export interface OpenRequest {
  id: string;
  reference: string;
  emergency_type: EmergencyType;
  priority: Priority;
  pickup_address: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
}

export interface DriverTrip {
  trip_id: string;
  request_id: string;
  reference: string;
  emergency_type: EmergencyType;
  priority: Priority;
  pickup_address: string;
  latitude: number | null;
  longitude: number | null;
  requested_at: string;
  request_status: RequestStatus;
  status: TripStatus;
  assignment_source: 'dispatcher' | 'driver_claim';
  hospital_id: string | null;
  hospital_name: string | null;
  eta_minutes: number | null;
  reject_reason: string | null;
  assigned_at: string;
  accepted_at: string | null;
  en_route_pickup_at: string | null;
  arrived_pickup_at: string | null;
  patient_onboard_at: string | null;
  en_route_hospital_at: string | null;
  arrived_hospital_at: string | null;
  completed_at: string | null;
  rejected_at: string | null;
  cancelled_at: string | null;
  admission_status: AdmissionStatus | null;
  hospital_ack_at: string | null;
  patient_name: string | null;
  patient_age: number | null;
  contact_phone: string | null;
  notes: string | null;
}

/** The signed-in driver's own row, or null when there is no approved driver record. */
export async function fetchMyDriver(userId: string): Promise<DriverRow | null> {
  return run<DriverRow>(db().from('drivers').select('*').eq('user_id', userId).maybeSingle());
}

export const setOnline = (online: boolean) => rpc<DriverRow>('driver_set_online', { p_online: online });

export const updateLocation = (latitude: number, longitude: number, source: DriverLocationSource) =>
  rpc<void>('driver_update_location', { p_lat: latitude, p_lon: longitude, p_source: source });

export async function listOpenRequests(): Promise<OpenRequest[]> {
  return (await rpc<OpenRequest[] | null>('driver_list_open_requests')) ?? [];
}

export const claimRequest = (requestId: string) => rpc<{ id: string }>('driver_claim_request', { p_request: requestId });

export const respondToAssignment = (tripId: string, accept: boolean, reason?: string) =>
  rpc<{ id: string }>('driver_respond', { p_trip: tripId, p_accept: accept, p_reason: reason ?? null });

export const advanceTrip = (tripId: string, expected: TripStatus, next: TripStatus) =>
  rpc<{ id: string }>('driver_advance_trip', { p_trip: tripId, p_expected: expected, p_next: next });

export const setDestination = (tripId: string, hospitalId: string, etaMinutes: number | null) =>
  rpc<{ id: string }>('driver_set_destination', { p_trip: tripId, p_hospital: hospitalId, p_eta: etaMinutes });

export async function listMyTrips(): Promise<DriverTrip[]> {
  return (await rpc<DriverTrip[] | null>('driver_trips')) ?? [];
}
