import { APP_IDENTITIES } from '@lifesaver/shared-config';
import { canAccessApp, canTransitionDriverStatus, normalizePhone } from '@lifesaver/shared-validation';
import { buildRoleAlertsWsUrl, buildTrackingWsUrl } from '@lifesaver/shared-api';
import {
  DRIVER_ROUTES,
  buildDriverUsageSummaryPlaceholder,
  routeForTripStatus,
} from '../navigation/routes';

describe('Driver Mobile App Milestone 1 navigation and shared packages', () => {
  test('uses dedicated standalone identity separate from citizen app', () => {
    expect(APP_IDENTITIES['driver-mobile'].slug).toBe('lifesaver-driver');
    expect(APP_IDENTITIES['driver-mobile'].scheme).toBe('lifesaver-driver');
  });

  test('routes active trip statuses cleanly across pickup and hospital screens', () => {
    expect(routeForTripStatus('ACCEPTED')).toBe(DRIVER_ROUTES.tripAccepted);
    expect(routeForTripStatus('EN_ROUTE_TO_PATIENT')).toBe(DRIVER_ROUTES.tripNavigatePickup);
    expect(routeForTripStatus('ARRIVED_AT_PICKUP')).toBe(DRIVER_ROUTES.tripNavigatePickup);
    expect(routeForTripStatus('PATIENT_ONBOARD')).toBe(DRIVER_ROUTES.tripPatientPickedUp);
    expect(routeForTripStatus('EN_ROUTE_TO_HOSPITAL')).toBe(DRIVER_ROUTES.tripNavigateHospital);
    expect(routeForTripStatus('ARRIVED_AT_HOSPITAL')).toBe(DRIVER_ROUTES.tripArrivedHospital);
    expect(routeForTripStatus('COMPLETED')).toBe(DRIVER_ROUTES.tripCompleted);
    expect(routeForTripStatus('AVAILABLE')).toBe(DRIVER_ROUTES.home);
  });

  test('enforces strict role isolation and valid driver transitions via shared validation', () => {
    expect(canAccessApp(['citizen'], 'driver-mobile')).toBe(false);
    expect(canAccessApp(['dispatcher'], 'driver-mobile')).toBe(false);
    expect(canAccessApp(['driver'], 'driver-mobile')).toBe(true);
    expect(canTransitionDriverStatus('ACCEPTED', 'EN_ROUTE_TO_PATIENT')).toBe(true);
    expect(canTransitionDriverStatus('ACCEPTED', 'COMPLETED')).toBe(false);
    expect(normalizePhone('9876543210')).toBe('+919876543210');
  });

  test('displays earnings strictly as em-dash placeholder alongside usage stats', () => {
    const summary = buildDriverUsageSummaryPlaceholder();
    expect(summary.earnings_display).toBe('—');
    expect(summary).toHaveProperty('todays_trips');
    expect(summary).toHaveProperty('completed_trips');
    expect(summary).toHaveProperty('estimated_distance_km');
    expect(summary).toHaveProperty('duty_minutes');
    expect(summary).toHaveProperty('acceptance_rate_pct');
  });

  test('builds authenticated WebSocket URLs for tracking and driver alert rooms', () => {
    expect(buildTrackingWsUrl('http://localhost:8000', 'em-1', 'jwt-tok')).toBe(
      'ws://localhost:8000/ws/tracking/em-1?token=jwt-tok',
    );
    expect(buildRoleAlertsWsUrl('https://api.example.com', 'driver:drv-1', 'jwt-tok')).toBe(
      'wss://api.example.com/ws/alerts/driver%3Adrv-1?token=jwt-tok',
    );
  });
});
