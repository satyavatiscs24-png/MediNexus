import { mapAuthError } from '../services/authErrors';
import {
  mapRegistrationError,
  resolveDriverEligibility,
  type DriverRoleApplicationRow,
} from '../services/driverRegistration';
import {
  classifyIdentifier,
  findCountry,
  identifierToPhone,
  isFutureIsoDate,
  isPasswordStrong,
  isValidLicenceNumber,
  isValidPhone,
  isValidVehicleRegistration,
  maskContact,
  toE164,
} from '../services/validation';
import type { DriverProfile, VerificationRecord } from '@lifesaver/shared-types';

const baseDriver: DriverProfile = {
  user_id: 'drv-1',
  full_name: 'Rohit Kumar',
  mobile: '+919876543210',
  licence_number: 'KA012021000111',
  licence_expiry: '2030-05-01',
  fitness_cert_expiry: '2028-12-31',
  insurance_expiry: '2028-06-30',
  ambulance_registration: 'KA-01-LS-108',
  ambulance_type: 'ALS',
  verification_status: 'verified',
  is_online: false,
  is_suspended: false,
  suspended_reason: null,
  latitude: null,
  longitude: null,
  location_source: null,
  location_updated_at: null,
  approved_at: '2026-12-01T10:00:00Z',
};

const baseApp: DriverRoleApplicationRow = {
  id: 'app-1',
  user_id: 'drv-1',
  requested_role: 'driver',
  status: 'pending',
  full_name: 'Rohit Kumar',
  mobile: '+919876543210',
  licence_number: 'KA012021000111',
  ambulance_registration: 'KA-01-LS-108',
  ambulance_type: 'ALS',
  review_note: null,
  reviewed_at: null,
  created_at: '2026-12-01T10:00:00Z',
};

const baseVerification: VerificationRecord = {
  id: 'ver-1',
  subject_type: 'driver',
  subject_id: 'drv-1',
  application_id: 'app-1',
  extracted_data: {},
  checks: [],
  ai_confidence: 90,
  outcome: 'needs_review',
  reviewer_decision: null,
  reviewer_note: null,
  appeal_note: null,
  created_at: '2026-12-01T10:00:00Z',
};

describe('Milestone 2 Auth, Validation, Registration & Verification Guards', () => {
  test('maps expired/invalid OTP, duplicate signup, rate limit, and network errors safely', () => {
    expect(mapAuthError({ code: 'otp_expired' }).code).toBe('otp_invalid');
    expect(mapAuthError({ message: 'Token has expired or is invalid' }).code).toBe('otp_invalid');
    expect(mapAuthError({ code: 'invalid_credentials' }).code).toBe('invalid_credentials');
    expect(mapAuthError({ code: 'email_not_confirmed' }).code).toBe('not_confirmed');
    expect(mapAuthError({ code: 'user_already_exists' }).code).toBe('user_exists');
    expect(mapAuthError({ code: 'sms_send_failed' }).code).toBe('provider_unavailable');
    expect(mapAuthError({ status: 429 }).code).toBe('rate_limited');
    expect(mapAuthError({ name: 'AuthRetryableFetchError' }).code).toBe('network');
  });

  test('validates credentials, E.164 phone numbers, licence/vehicle formats, and future expiry dates', () => {
    const india = findCountry('+91');
    expect(isValidPhone('9876543210', india)).toBe(true);
    expect(isValidPhone('12345', india)).toBe(false);
    expect(toE164('09876543210', '+91')).toBe('+919876543210');
    expect(classifyIdentifier('driver@lifesaver.org')).toBe('email');
    expect(classifyIdentifier('9876543210')).toBe('phone');
    expect(identifierToPhone('9876543210', '+91')).toBe('+919876543210');
    expect(maskContact('+919876543210', '+91')).toContain('3210');
    expect(isPasswordStrong('Driver@2026')).toBe(true);
    expect(isPasswordStrong('weakpass')).toBe(false);
    expect(isValidLicenceNumber('KA012021000111')).toBe(true);
    expect(isValidVehicleRegistration('KA-01-LS-108')).toBe(true);
    const fixedNow = new Date('2026-12-02T00:00:00Z');
    expect(isFutureIsoDate('2027-01-01', fixedNow)).toBe(true);
    expect(isFutureIsoDate('2025-12-31', fixedNow)).toBe(false);
  });

  test('maps duplicate pending role applications cleanly', () => {
    const dup = mapRegistrationError({ code: '23505', message: 'duplicate key value violates role_applications_one_pending' });
    expect(dup.code).toBe('duplicate_pending');
    expect(mapRegistrationError({ message: 'ls_already_has_role' }).code).toBe('already_driver');
  });

  test('resolves all driver verification states and blocks unverified/suspended drivers from going online', () => {
    expect(
      resolveDriverEligibility({
        roles: ['citizen'],
        driver: null,
        latestApplication: null,
        latestVerification: null,
      }),
    ).toMatchObject({ eligibility: 'needs_application', isEligibleToGoOnline: false });

    expect(
      resolveDriverEligibility({
        roles: ['citizen'],
        driver: null,
        latestApplication: { ...baseApp, status: 'pending' },
        latestVerification: baseVerification,
      }),
    ).toMatchObject({ eligibility: 'pending', isEligibleToGoOnline: false });

    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: { ...baseDriver, verification_status: 'pending' },
        latestApplication: { ...baseApp, status: 'approved' },
        latestVerification: baseVerification,
      }),
    ).toMatchObject({ eligibility: 'pending', isEligibleToGoOnline: false });

    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: { ...baseDriver, verification_status: 'failed' },
        latestApplication: { ...baseApp, status: 'approved' },
        latestVerification: { ...baseVerification, outcome: 'failed', reviewer_note: 'Blurred DL scan' },
      }),
    ).toMatchObject({ eligibility: 'rejected', isEligibleToGoOnline: false, reason: 'Blurred DL scan' });

    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: { ...baseDriver, is_suspended: true, suspended_reason: 'Fitness expired' },
        latestApplication: { ...baseApp, status: 'approved' },
        latestVerification: { ...baseVerification, outcome: 'verified' },
      }),
    ).toMatchObject({ eligibility: 'suspended', isEligibleToGoOnline: false, reason: 'Fitness expired' });

    expect(
      resolveDriverEligibility({
        roles: ['driver'],
        driver: baseDriver,
        latestApplication: { ...baseApp, status: 'approved' },
        latestVerification: { ...baseVerification, outcome: 'verified' },
      }),
    ).toMatchObject({ eligibility: 'approved', isEligibleToGoOnline: true, reason: null });
  });
});
