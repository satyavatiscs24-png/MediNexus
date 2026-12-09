import type { AmbulanceRecord, DriverOffer, DriverProfile } from '@lifesaver/shared-types';
import { buildMapsDestinationUrl } from '../components/ActiveTripGuardCard';
import {
  MIGRATION_008_FEATURES_AVAILABLE,
  computeDriverUsageSummary,
  fetchDriverDashboardData,
  fetchDriverNotificationPreferences,
  mapDriverDutyError,
  normalizeRpcTripRow,
  progressActiveTrip,
  reportVehicleIssue,
  respondToEmergencyOffer,
  saveDriverNotificationPreferences,
  submitEquipmentCheck,
  toggleDriverAvailability,
  transmitDriverLocation,
} from '../services/driverDuty';
import { buildDemoSimulatedFix, captureRealDeviceGpsFix } from '../services/driverLocation';
import { resolveDriverEligibility } from '../services/driverRegistration';
import { driverApiClient } from '../services/api';
import * as supabaseMod from '../services/supabase';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const ExpoLocation = jest.requireMock('expo-location') as {
  hasServicesEnabledAsync: jest.Mock;
  requestForegroundPermissionsAsync: jest.Mock;
  getCurrentPositionAsync: jest.Mock;
};

const verifiedDriver: DriverProfile = {
  user_id: 'drv-1',
  full_name: 'Arjun K.',
  mobile: '+919800000101',
  licence_number: 'KA012021000111',
  licence_expiry: '2030-05-01',
  fitness_cert_expiry: '2029-01-01',
  insurance_expiry: '2029-01-01',
  ambulance_registration: 'KA-01-LS-108',
  ambulance_type: 'ALS',
  verification_status: 'verified',
  is_online: true,
  is_suspended: false,
  suspended_reason: null,
  latitude: 12.9716,
  longitude: 77.5946,
  location_source: 'gps',
  location_updated_at: '2026-12-03T05:00:00Z',
  approved_at: '2026-12-01T10:00:00Z',
};

const pendingAmbulance: AmbulanceRecord = {
  id: 'amb-1',
  driver_id: 'drv-1',
  registration: 'KA-01-LS-108',
  ambulance_type: 'ALS',
  vehicle_model: 'Force Traveller',
  fitness_expiry: '2029-01-01',
  insurance_expiry: '2029-01-01',
  verification_status: 'pending',
  is_demo: false,
};

describe('Milestone 3 Driver Duty, Offers, Telemetry & 001-007 Sync', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  test('marks Migration 008 unavailable and enforces ambulance status when ambulance row exists', () => {
    expect(MIGRATION_008_FEATURES_AVAILABLE).toBe(false);

    // Pre-008: verified driver with no ambulances row yet remains operational
    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: verifiedDriver,
        ambulance: null,
        latestApplication: null,
        latestVerification: null,
      }).isEligibleToGoOnline,
    ).toBe(true);

    // Existing pending/failed ambulance blocks duty cleanly
    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: verifiedDriver,
        ambulance: pendingAmbulance,
        latestApplication: null,
        latestVerification: null,
      }),
    ).toMatchObject({ eligibility: 'pending', isEligibleToGoOnline: false });

    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: verifiedDriver,
        ambulance: { ...pendingAmbulance, verification_status: 'failed' },
        latestApplication: null,
        latestVerification: null,
      }),
    ).toMatchObject({ eligibility: 'rejected', isEligibleToGoOnline: false });
  });

  test('maps backend/Postgres domain errors accurately', () => {
    expect(mapDriverDutyError(new Error('LifeSaver API 409: ls_taken')).code).toBe('taken');
    expect(mapDriverDutyError(new Error('ls_busy')).code).toBe('busy');
    expect(mapDriverDutyError(new Error('ls_not_online')).code).toBe('not_online');
    expect(mapDriverDutyError(new Error('ls_no_hospital')).code).toBe('needs_hospital');
    expect(mapDriverDutyError(new Error('ls_driver_suspended')).code).toBe('ineligible');
    expect(mapDriverDutyError(new Error('LifeSaver API 403: ls_forbidden')).code).toBe('forbidden');
  });

  test('strictly separates real device GPS from demo simulation and refuses silent fallback', async () => {
    ExpoLocation.hasServicesEnabledAsync.mockResolvedValueOnce(false);
    await expect(captureRealDeviceGpsFix()).rejects.toMatchObject({ code: 'services_off' });

    ExpoLocation.hasServicesEnabledAsync.mockResolvedValueOnce(true);
    ExpoLocation.requestForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    await expect(captureRealDeviceGpsFix()).rejects.toMatchObject({ code: 'permission_denied' });

    ExpoLocation.hasServicesEnabledAsync.mockResolvedValueOnce(true);
    ExpoLocation.requestForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'granted' });
    ExpoLocation.getCurrentPositionAsync.mockResolvedValueOnce({
      coords: { latitude: 12.9722, longitude: 77.5955, heading: 90, speed: 10 },
    });
    const realFix = await captureRealDeviceGpsFix();
    expect(realFix.source).toBe('gps');
    expect(realFix.speedKmh).toBe(36);

    const demoFix = buildDemoSimulatedFix(1, { latitude: 12.97, longitude: 77.59 }, { latitude: 12.98, longitude: 77.60 });
    expect(demoFix.source).toBe('demo');
    expect(demoFix.latitude).toBeGreaterThan(12.97);
  });

  test('normalizes 003 trip RPC rows and computes usage summary with "—" earnings', () => {
    const trip = normalizeRpcTripRow({
      trip_id: 'trip-1',
      request_id: 'req-1',
      reference: 'LS-1009',
      emergency_type: 'heart_breathing',
      priority: 'critical',
      pickup_address: 'MG Road',
      latitude: 12.9716,
      longitude: 77.5946,
      request_status: 'completed',
      status: 'completed',
      assignment_source: 'driver_claim',
      hospital_id: 'hosp-1',
      hospital_name: 'Demo City General',
      assigned_at: new Date().toISOString(),
      accepted_at: '2026-12-03T05:00:00Z',
      completed_at: '2026-12-03T05:18:00Z',
    });

    expect(trip.driver_status).toBe('COMPLETED');
    const summary = computeDriverUsageSummary([trip]);
    expect(summary.completed_trips).toBe(1);
    expect(summary.duty_minutes).toBe(18);
    expect(summary.earnings_display).toBe('—');
  });

  test('routes FastAPI calls cleanly and falls back to 001-007 Supabase RPCs on network unavailability', async () => {
    const spyAvail = jest.spyOn(driverApiClient, 'driverSetAvailability').mockResolvedValue(verifiedDriver);
    const updated = await toggleDriverAvailability('drv-1', true, {
      latitude: 12.9716,
      longitude: 77.5946,
      source: 'gps',
    });
    expect(updated.is_online).toBe(true);
    expect(spyAvail).toHaveBeenCalledWith({
      is_online: true,
      latitude: 12.9716,
      longitude: 77.5946,
      source: 'gps',
    });

    // Standby demo simulation MUST preserve source='demo' (never label simulated coords as 'gps')
    await transmitDriverLocation({
      emergencyId: null,
      tripId: null,
      latitude: 12.9722,
      longitude: 77.5955,
      source: 'demo',
    });
    expect(spyAvail).toHaveBeenCalledWith({
      is_online: true,
      latitude: 12.9722,
      longitude: 77.5955,
      source: 'demo',
    });

    // 403 server rejection must NOT be bypassed by Supabase fallback
    jest.spyOn(driverApiClient, 'driverSetAvailability').mockRejectedValueOnce(new Error('LifeSaver API 403: ls_driver_suspended'));
    await expect(toggleDriverAvailability('drv-1', true)).rejects.toMatchObject({ code: 'ineligible' });

    // Simulate FastAPI unreachable on mobile device -> real 001-007 Supabase RPC sync executes
    jest.spyOn(driverApiClient, 'driverListOffers').mockRejectedValueOnce(new Error('Network request failed'));
    jest.spyOn(driverApiClient, 'driverListTrips').mockRejectedValueOnce(new Error('Network request failed'));
    jest.spyOn(driverApiClient, 'driverRespondEmergency').mockRejectedValueOnce(new Error('Network request failed'));
    jest.spyOn(driverApiClient, 'driverAdvanceStatus').mockRejectedValueOnce(new Error('Network request failed'));
    jest.spyOn(driverApiClient, 'pushDriverLocation').mockRejectedValueOnce(new Error('Network request failed'));

    const mockRpc = jest.fn(async (fn: string) => {
      if (fn === 'driver_list_open_requests') {
        return {
          data: [
            {
              id: 'req-open-1',
              reference: 'LS-2001',
              emergency_type: 'accident_injury',
              priority: 'high',
              pickup_address: 'Indiranagar 100ft',
              latitude: 12.975,
              longitude: 77.64,
              created_at: '2026-12-03T05:10:00Z',
            },
          ],
          error: null,
        };
      }
      if (fn === 'driver_trips') {
        return { data: [], error: null };
      }
      if (fn === 'driver_claim_request') {
        return { data: { id: 'trip-claimed-1' }, error: null };
      }
      if (fn === 'record_trip_location') {
        // Simulate 004 missing -> verify graceful 003 driver_update_location fallback
        return { data: null, error: { message: 'Could not find function record_trip_location' } };
      }
      return { data: { id: 'ok' }, error: null };
    });

    const fakeTable = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data, error: null }),
          eq: () => ({
            order: () => ({ limit: async () => ({ data: [], error: null }) }),
          }),
          then: (cb: (val: unknown) => unknown) => Promise.resolve(cb({ data, error: null })),
        }),
      }),
    });

    Object.defineProperty(supabaseMod, 'supabase', {
      value: {
        rpc: mockRpc,
        from: jest.fn((tbl: string) => {
          if (tbl === 'user_roles') return fakeTable([{ role: 'driver' }]);
          if (tbl === 'drivers') return fakeTable(verifiedDriver);
          if (tbl === 'ambulances') return fakeTable(null);
          return fakeTable([]);
        }),
      },
      configurable: true,
    });

    const dash = await fetchDriverDashboardData('drv-1', { latitude: 12.97, longitude: 77.59 });
    expect(dash.offers).toHaveLength(1);
    expect(dash.offers[0].reference).toBe('LS-2001');

    const offer: DriverOffer = dash.offers[0];
    const claimed = await respondToEmergencyOffer('drv-1', offer, true);
    expect(claimed.claimed).toBe(true);
    expect(claimed.tripId).toBe('trip-claimed-1');

    await progressActiveTrip({
      userId: 'drv-1',
      tripId: 'trip-claimed-1',
      emergencyId: 'req-open-1',
      expectedDbStatus: 'accepted',
      nextDriverStatus: 'EN_ROUTE_TO_PATIENT',
    });
    expect(mockRpc).toHaveBeenCalledWith('driver_advance_trip', {
      p_trip: 'trip-claimed-1',
      p_expected: 'accepted',
      p_next: 'en_route_pickup',
    });

    await transmitDriverLocation({
      emergencyId: 'req-open-1',
      tripId: 'trip-claimed-1',
      latitude: 12.974,
      longitude: 77.61,
      source: 'demo',
    });
    expect(mockRpc).toHaveBeenCalledWith('driver_update_location', {
      p_lat: 12.974,
      p_lon: 77.61,
      p_source: 'demo',
    });
  });

  test('checklist, issue reporting, notification prefs, and hospital map coordinates work cleanly', async () => {
    const checkSpy = jest.spyOn(driverApiClient, 'driverSubmitEquipmentCheck').mockResolvedValueOnce({
      id: 'chk-1',
      driver_id: 'drv-1',
      oxygen_ready: true,
      defibrillator_ready: true,
      stretcher_ready: true,
      first_aid_ready: true,
      suction_ready: false,
      monitor_ready: true,
      notes: 'Suction tube replaced',
      checked_at: '2026-12-03T09:55:00Z',
    });
    const savedCheck = await submitEquipmentCheck('drv-1', {
      oxygen_ready: true,
      defibrillator_ready: true,
      stretcher_ready: true,
      first_aid_ready: true,
      suction_ready: false,
      monitor_ready: true,
      notes: '  Suction tube replaced  ',
    });
    expect(savedCheck.id).toBe('chk-1');
    expect(checkSpy).toHaveBeenCalled();

    await expect(
      reportVehicleIssue('drv-1', { category: 'tires', severity: 'high', description: 'bad' }),
    ).rejects.toThrow(/between 5 and 500/i);

    const issueSpy = jest.spyOn(driverApiClient, 'driverReportIssue').mockResolvedValueOnce({
      id: 'iss-1',
      driver_id: 'drv-1',
      category: 'oxygen_system',
      severity: 'critical',
      description: 'Oxygen regulator pressure drop',
      status: 'open',
      created_at: '2026-12-03T09:56:00Z',
    });
    const savedIssue = await reportVehicleIssue('drv-1', {
      category: 'oxygen_system',
      severity: 'critical',
      description: 'Oxygen regulator pressure drop',
    });
    expect(savedIssue.status).toBe('open');
    expect(issueSpy).toHaveBeenCalled();

    Object.defineProperty(supabaseMod, 'supabase', {
      value: {
        from: jest.fn(() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { trip_updates: true, emergency_alerts: false }, error: null }),
            }),
          }),
          upsert: () => ({
            select: () => ({
              single: async () => ({ data: { trip_updates: false, emergency_alerts: true }, error: null }),
            }),
          }),
        })),
      },
      configurable: true,
    });
    const prefs = await fetchDriverNotificationPreferences('drv-1');
    expect(prefs.emergency_alerts).toBe(false);
    const updatedPrefs = await saveDriverNotificationPreferences('drv-1', {
      trip_updates: false,
      emergency_alerts: true,
    });
    expect(updatedPrefs.emergency_alerts).toBe(true);

    // Priority 3: Real coordinates used in Maps URL; safe label search fallback when null
    expect(buildMapsDestinationUrl(12.9716, 77.5946, 'City General Hospital', 'android')).toBe(
      'geo:12.9716,77.5946?q=12.9716,77.5946(City%20General%20Hospital)',
    );
    expect(buildMapsDestinationUrl(null, null, 'City General Hospital', 'android')).toBe(
      'geo:0,0?q=City%20General%20Hospital',
    );
  });
});
