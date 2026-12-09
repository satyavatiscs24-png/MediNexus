import type { DriverEmergencyStatus } from '@lifesaver/shared-types';

/**
 * Canonical Expo Router destinations for the standalone LifeSaver Driver App.
 */
export const DRIVER_ROUTES = {
  splash: '/',
  login: '/(auth)/login',
  signup: '/(auth)/signup',
  verifyOtp: '/(auth)/verify-otp',
  onboardingApply: '/onboarding/apply',
  verificationStatus: '/onboarding/verification-status',
  home: '/(tabs)/home',
  history: '/(tabs)/history',
  profile: '/(tabs)/profile',
  tripAccepted: '/trip/accepted',
  tripNavigatePickup: '/trip/navigate-pickup',
  tripPatientPickedUp: '/trip/patient-picked-up',
  tripNavigateHospital: '/trip/navigate-hospital',
  tripArrivedHospital: '/trip/arrived-hospital',
  tripCompleted: '/trip/completed',
  vehicleChecklist: '/vehicle/checklist',
  vehicleReportIssue: '/vehicle/report-issue',
  notifications: '/notifications',
  settings: '/settings',
  support: '/support',
} as const;

export type DriverRoutePath = (typeof DRIVER_ROUTES)[keyof typeof DRIVER_ROUTES];

/** Maps active trip status to the primary Driver journey screen. */
export function routeForTripStatus(status: DriverEmergencyStatus): DriverRoutePath {
  switch (status) {
    case 'ACCEPTED':
      return DRIVER_ROUTES.tripAccepted;
    case 'EN_ROUTE_TO_PATIENT':
    case 'ARRIVED_AT_PICKUP':
      return DRIVER_ROUTES.tripNavigatePickup;
    case 'PATIENT_ONBOARD':
      return DRIVER_ROUTES.tripPatientPickedUp;
    case 'EN_ROUTE_TO_HOSPITAL':
      return DRIVER_ROUTES.tripNavigateHospital;
    case 'ARRIVED_AT_HOSPITAL':
    case 'HANDOFF_COMPLETED':
      return DRIVER_ROUTES.tripArrivedHospital;
    case 'COMPLETED':
      return DRIVER_ROUTES.tripCompleted;
    default:
      return DRIVER_ROUTES.home;
  }
}

export function buildDriverUsageSummaryPlaceholder() {
  return {
    todays_trips: 0,
    completed_trips: 0,
    cancelled_trips: 0,
    estimated_distance_km: 0,
    duty_minutes: 0,
    acceptance_rate_pct: 0,
    earnings_display: '—' as const,
  };
}
