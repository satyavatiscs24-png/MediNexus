import { rpc } from './db';
import type { AdmissionStatus, AmbulanceType, DriverLocationSource, TripStatus } from '@/utils/trip';

/** What a citizen may see of the trip for their own request. No driver phone, licence or full name. */
export interface CitizenTrip {
  trip_id: string;
  status: TripStatus;
  driver_first_name: string;
  ambulance_registration: string;
  ambulance_type: AmbulanceType;
  hospital_name: string | null;
  eta_minutes: number | null;
  admission_status: AdmissionStatus | null;
  assigned_at: string;
  accepted_at: string | null;
  en_route_pickup_at: string | null;
  arrived_pickup_at: string | null;
  patient_onboard_at: string | null;
  en_route_hospital_at: string | null;
  arrived_hospital_at: string | null;
  completed_at: string | null;
  driver_latitude: number | null;
  driver_longitude: number | null;
  location_source: DriverLocationSource | null;
  location_updated_at: string | null;
}

export async function getTripForRequest(requestId: string): Promise<CitizenTrip | null> {
  const rows = await rpc<CitizenTrip[] | null>('get_trip_for_request', { p_request: requestId });
  return rows && rows.length > 0 ? rows[0] : null;
}
