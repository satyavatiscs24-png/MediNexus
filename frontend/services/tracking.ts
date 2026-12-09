import { supabase } from './supabase';
import { fetchRequest, listMyRequests } from './emergency';
import { getTripForRequest, type CitizenTrip } from './tripView';
import {
  DEMO_HOSPITAL_POINT,
  DEMO_PICKUP_POINT,
  type LatLng,
  type SignalPriorityState,
} from '@/utils/tracking';
import { isActive, type EmergencyType } from '@/utils/emergency';
import type { TripStatus } from '@/utils/trip';

export interface TrackingContext {
  mode: 'live_request' | 'demo_preview';
  requestId: string | null;
  reference: string;
  emergencyType: EmergencyType;
  pickupAddress: string;
  pickupCoordinate: LatLng;
  hospitalName: string;
  hospitalAddress: string;
  hospitalCoordinate: LatLng;
  trip: CitizenTrip | null;
  driverCoordinate: LatLng | null;
  locationSource: 'gps' | 'demo' | null;
  locationUpdatedAt: string | null;
  tripStatus: TripStatus | null;
  etaMinutes: number | null;
  migration004Available: boolean;
}

interface RpcTrackingRow {
  request_id: string;
  trip_id: string | null;
  pickup_address: string;
  pickup_latitude: number | null;
  pickup_longitude: number | null;
  hospital_id: string | null;
  hospital_name: string | null;
  hospital_address: string | null;
  hospital_latitude: number | null;
  hospital_longitude: number | null;
  driver_latitude: number | null;
  driver_longitude: number | null;
  location_source: 'gps' | 'demo' | null;
  location_updated_at: string | null;
  trip_status: TripStatus | null;
  eta_minutes: number | null;
}

function buildDemoContext(): TrackingContext {
  return {
    mode: 'demo_preview',
    requestId: null,
    reference: 'DEMO-SIM',
    emergencyType: 'heart_breathing',
    pickupAddress: 'Riverside Sector 4 (Demo Pickup)',
    pickupCoordinate: DEMO_PICKUP_POINT,
    hospitalName: 'Demo City General Hospital',
    hospitalAddress: 'Demo Corridor · Not a real facility',
    hospitalCoordinate: DEMO_HOSPITAL_POINT,
    trip: null,
    driverCoordinate: null,
    locationSource: 'demo',
    locationUpdatedAt: null,
    tripStatus: 'en_route_hospital',
    etaMinutes: 7,
    migration004Available: false,
  };
}

/**
 * Loads active tracking context for an emergency request (or the latest active request),
 * trying migration 004 RPC first and falling back cleanly to Phase 5-7 RPCs or demo preview.
 */
export async function loadTrackingContext(explicitRequestId?: string): Promise<TrackingContext> {
  if (!supabase) return buildDemoContext();

  let targetId = explicitRequestId;
  if (!targetId) {
    try {
      const mine = await listMyRequests();
      const active = mine.find((r) => isActive(r.status));
      targetId = active?.id;
    } catch {
      return buildDemoContext();
    }
  }
  if (!targetId) return buildDemoContext();

  try {
    const req = await fetchRequest(targetId);
    const pickupCoordinate: LatLng =
      req.latitude != null && req.longitude != null
        ? { latitude: req.latitude, longitude: req.longitude }
        : DEMO_PICKUP_POINT;

    // Try Phase 8 migration 004 RPC first; degrade cleanly if 004 was not applied yet.
    const { data: ctxRows, error: rpcErr } = await supabase.rpc('get_trip_tracking_context', { p_request: targetId });
    const ctx = !rpcErr && Array.isArray(ctxRows) && ctxRows.length > 0 ? (ctxRows[0] as RpcTrackingRow) : null;
    const trip = await getTripForRequest(targetId).catch(() => null);

    if (ctx) {
      const hospitalCoordinate: LatLng =
        ctx.hospital_latitude != null && ctx.hospital_longitude != null
          ? { latitude: ctx.hospital_latitude, longitude: ctx.hospital_longitude }
          : DEMO_HOSPITAL_POINT;
      const driverCoordinate: LatLng | null =
        ctx.driver_latitude != null && ctx.driver_longitude != null
          ? { latitude: ctx.driver_latitude, longitude: ctx.driver_longitude }
          : null;

      return {
        mode: 'live_request',
        requestId: req.id,
        reference: req.reference,
        emergencyType: req.emergency_type,
        pickupAddress: ctx.pickup_address || req.pickup_address,
        pickupCoordinate,
        hospitalName: ctx.hospital_name ?? trip?.hospital_name ?? 'Demo City General Hospital',
        hospitalAddress: ctx.hospital_address ?? 'Demo Hospital Destination',
        hospitalCoordinate,
        trip,
        driverCoordinate,
        locationSource: ctx.location_source ?? trip?.location_source ?? null,
        locationUpdatedAt: ctx.location_updated_at ?? trip?.location_updated_at ?? null,
        tripStatus: ctx.trip_status ?? trip?.status ?? null,
        etaMinutes: ctx.eta_minutes ?? trip?.eta_minutes ?? null,
        migration004Available: true,
      };
    }

    const driverCoordinate: LatLng | null =
      trip?.driver_latitude != null && trip?.driver_longitude != null
        ? { latitude: trip.driver_latitude, longitude: trip.driver_longitude }
        : null;

    return {
      mode: 'live_request',
      requestId: req.id,
      reference: req.reference,
      emergencyType: req.emergency_type,
      pickupAddress: req.pickup_address,
      pickupCoordinate,
      hospitalName: trip?.hospital_name ?? 'Awaiting Hospital Confirmation',
      hospitalAddress: trip?.hospital_name ? `${trip.hospital_name} (Verified Facility)` : 'Destination pending driver selection',
      hospitalCoordinate: DEMO_HOSPITAL_POINT,
      trip,
      driverCoordinate,
      locationSource: trip?.location_source ?? null,
      locationUpdatedAt: trip?.location_updated_at ?? null,
      tripStatus: trip?.status ?? null,
      etaMinutes: trip?.eta_minutes ?? null,
      migration004Available: false,
    };
  } catch {
    return buildDemoContext();
  }
}

/** Optional best-effort signal-priority event log when migration 004 is applied. */
export async function recordSimulatedSignalEvent(
  tripId: string | null | undefined,
  signalUuid: string,
  state: SignalPriorityState,
): Promise<void> {
  if (!supabase || !tripId) return;
  const dbStatus = state === 'preempted_green' ? 'preempted_demo' : state === 'cleared' ? 'cleared' : 'requested';
  try {
    await supabase.rpc('log_signal_priority', { p_trip: tripId, p_signal: signalUuid, p_status: dbStatus });
  } catch {
    // Non-blocking: local simulation continues even without migration 004 or signal UUIDs.
  }
}
