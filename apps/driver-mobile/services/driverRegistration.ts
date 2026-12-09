import type {
  AmbulanceRecord,
  AmbulanceType,
  AppRole,
  DriverProfile,
  VerificationRecord,
} from '@lifesaver/shared-types';
import { driverApiClient } from './api';
import { supabase } from './supabase';

export type DriverEligibilityState =
  | 'needs_application'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'suspended';

export interface DriverRoleApplicationRow {
  id: string;
  user_id: string;
  requested_role: 'driver' | 'hospital_staff';
  status: 'pending' | 'approved' | 'rejected';
  full_name: string;
  mobile: string;
  licence_number: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface DriverStatusSnapshot {
  roles: AppRole[];
  driver: DriverProfile | null;
  ambulance: AmbulanceRecord | null;
  latestApplication: DriverRoleApplicationRow | null;
  latestVerification: VerificationRecord | null;
  eligibility: DriverEligibilityState;
  isEligibleToGoOnline: boolean;
  reason: string | null;
}

export interface DriverRegistrationInput {
  fullName: string;
  mobile: string;
  licenceNumber: string;
  licenceExpiry: string;
  ambulanceRegistration: string;
  ambulanceType: AmbulanceType;
  vehicleModel: string;
  fitnessExpiry: string;
  insuranceExpiry: string;
  licenceDocRef: string;
  rcFitnessDocRef: string;
  insuranceDocRef: string;
}

export class RegistrationError extends Error {
  constructor(
    public code:
      | 'not_configured'
      | 'duplicate_pending'
      | 'already_driver'
      | 'validation'
      | 'forbidden'
      | 'network'
      | 'unknown',
    message: string,
  ) {
    super(message);
    this.name = 'RegistrationError';
  }
}

export function mapRegistrationError(err: unknown): RegistrationError {
  if (err instanceof RegistrationError) return err;
  const e = (typeof err === 'object' && err ? err : {}) as { code?: string; message?: string };
  const code = (e.code ?? '').toUpperCase();
  const msg = (e.message ?? '').toLowerCase();

  if (code === '23505' || msg.includes('duplicate') || msg.includes('role_applications_one_pending')) {
    return new RegistrationError(
      'duplicate_pending',
      'You already have a pending driver application awaiting review. Check Verification Status instead of submitting again.',
    );
  }
  if (msg.includes('ls_already_has_role')) {
    return new RegistrationError('already_driver', 'Your account already holds the driver role.');
  }
  if (code === '42501' || msg.includes('ls_forbidden') || msg.includes('forbidden')) {
    return new RegistrationError('forbidden', 'You do not have permission to perform this action.');
  }
  if (code === '23514' || code === '22P02' || msg.includes('ls_invalid')) {
    return new RegistrationError('validation', 'Some details did not pass server validation. Review your inputs.');
  }
  if (msg.includes('network') || msg.includes('failed to fetch') || msg.includes('fetch')) {
    return new RegistrationError('network', 'Could not reach LifeSaver backend/Supabase. Check your connection.');
  }
  return new RegistrationError('unknown', e.message || 'Could not submit driver registration. Please try again.');
}

/**
 * Resolves unified driver verification & duty eligibility across `user_roles`, `drivers`,
 * `role_applications`, and `verification_records` (migrations 001, 003, 007).
 */
export function resolveDriverEligibility(params: {
  roles: readonly AppRole[];
  driver: DriverProfile | null;
  ambulance?: AmbulanceRecord | null;
  latestApplication: DriverRoleApplicationRow | null;
  latestVerification: VerificationRecord | null;
}): { eligibility: DriverEligibilityState; isEligibleToGoOnline: boolean; reason: string | null } {
  const { roles, driver, ambulance, latestApplication, latestVerification } = params;

  if (driver?.is_suspended || driver?.verification_status === 'suspended' || ambulance?.verification_status === 'suspended') {
    return {
      eligibility: 'suspended',
      isEligibleToGoOnline: false,
      reason: driver?.suspended_reason || 'Your driver or ambulance profile is suspended. Contact dispatch admin.',
    };
  }

  if (ambulance && ambulance.verification_status === 'failed') {
    return {
      eligibility: 'rejected',
      isEligibleToGoOnline: false,
      reason: 'Assigned ambulance verification was rejected. Submit an updated vehicle verification.',
    };
  }

  if (roles.includes('driver') && driver && driver.verification_status === 'verified' && !driver.is_suspended) {
    if (ambulance && ambulance.verification_status !== 'verified') {
      return {
        eligibility: 'pending',
        isEligibleToGoOnline: false,
        reason: 'Your assigned ambulance verification is pending admin approval.',
      };
    }
    return {
      eligibility: 'approved',
      isEligibleToGoOnline: true,
      reason: null,
    };
  }

  if (driver && (driver.verification_status === 'failed' || latestVerification?.outcome === 'failed')) {
    return {
      eligibility: 'rejected',
      isEligibleToGoOnline: false,
      reason:
        latestVerification?.reviewer_note ||
        latestApplication?.review_note ||
        'Verification check failed. Review details and submit an appeal.',
    };
  }

  if (latestVerification?.outcome === 'failed') {
    return {
      eligibility: 'rejected',
      isEligibleToGoOnline: false,
      reason: latestVerification.reviewer_note || 'Submitted documents did not pass review. You can appeal below.',
    };
  }

  if (latestApplication?.status === 'rejected' && !roles.includes('driver')) {
    return {
      eligibility: 'rejected',
      isEligibleToGoOnline: false,
      reason: latestApplication.review_note || 'Your driver application was declined.',
    };
  }

  if (
    latestApplication?.status === 'pending' ||
    latestVerification?.outcome === 'needs_review' ||
    (driver !== null && (driver.verification_status === 'pending' || driver.verification_status === 'needs_review'))
  ) {
    return {
      eligibility: 'pending',
      isEligibleToGoOnline: false,
      reason: 'Your driver application & verification documents are currently under admin review.',
    };
  }

  return {
    eligibility: 'needs_application',
    isEligibleToGoOnline: false,
    reason: 'Submit your driver & ambulance application to begin verification.',
  };
}

export async function loadDriverEligibility(userId: string): Promise<DriverStatusSnapshot> {
  if (!supabase) {
    throw new RegistrationError('not_configured', 'Supabase client is not configured.');
  }

  const [rolesRes, driverRes, ambRes, appsRes, verRes] = await Promise.all([
    supabase.from('user_roles').select('role').eq('user_id', userId),
    supabase.from('drivers').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('ambulances').select('*').eq('driver_id', userId).maybeSingle(),
    supabase
      .from('role_applications')
      .select('*')
      .eq('user_id', userId)
      .eq('requested_role', 'driver')
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('verification_records')
      .select('*')
      .eq('submitted_by', userId)
      .eq('subject_type', 'driver')
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  if (rolesRes.error) throw mapRegistrationError(rolesRes.error);
  if (driverRes.error) throw mapRegistrationError(driverRes.error);
  if (appsRes.error) throw mapRegistrationError(appsRes.error);

  const roles = ((rolesRes.data ?? []) as { role: AppRole }[]).map((r) => r.role);
  const driver = (driverRes.data as DriverProfile | null) ?? null;
  const ambulance = (!ambRes.error ? (ambRes.data as AmbulanceRecord | null) : null) ?? null;
  const latestApplication = ((appsRes.data ?? [])[0] as DriverRoleApplicationRow | undefined) ?? null;
  const latestVerification =
    (!verRes.error ? ((verRes.data ?? [])[0] as VerificationRecord | undefined) : undefined) ?? null;

  const resolved = resolveDriverEligibility({
    roles,
    driver,
    ambulance,
    latestApplication,
    latestVerification,
  });

  return {
    roles,
    driver,
    ambulance,
    latestApplication,
    latestVerification,
    ...resolved,
  };
}

/**
 * Inserts the `role_applications` row (003) and submits verification evidence via
 * Phase 2 `POST /api/v1/verification/submit` (007). Returns warning if FastAPI submit needs retry.
 */
export async function submitDriverRegistration(
  userId: string,
  input: DriverRegistrationInput,
): Promise<{
  application: DriverRoleApplicationRow;
  verification: VerificationRecord | null;
  verificationWarning: string | null;
}> {
  if (!supabase) {
    throw new RegistrationError('not_configured', 'Supabase client is not configured.');
  }

  let application: DriverRoleApplicationRow;
  try {
    const { data, error } = await supabase
      .from('role_applications')
      .insert({
        requested_role: 'driver',
        full_name: input.fullName.trim(),
        mobile: input.mobile.trim(),
        licence_number: input.licenceNumber.trim().toUpperCase(),
        ambulance_registration: input.ambulanceRegistration.trim().toUpperCase(),
        ambulance_type: input.ambulanceType,
      })
      .select('*')
      .single();

    if (error) throw error;
    application = data as DriverRoleApplicationRow;
  } catch (err) {
    throw mapRegistrationError(err);
  }

  try {
    const verification = await driverApiClient.submitVerificationApplication({
      subject_type: 'driver',
      subject_id: userId,
      application_id: application.id,
      extracted_data: {
        full_name: input.fullName.trim(),
        mobile: input.mobile.trim(),
        licence_number: input.licenceNumber.trim().toUpperCase(),
        licence_expiry: input.licenceExpiry.trim(),
        ambulance_registration: input.ambulanceRegistration.trim().toUpperCase(),
        ambulance_type: input.ambulanceType,
        vehicle_model: input.vehicleModel.trim(),
        fitness_expiry: input.fitnessExpiry.trim(),
        insurance_expiry: input.insuranceExpiry.trim(),
        licence_doc_ref: input.licenceDocRef.trim(),
        rc_fitness_doc_ref: input.rcFitnessDocRef.trim(),
        insurance_doc_ref: input.insuranceDocRef.trim(),
        documents_uploaded: Boolean(
          input.licenceDocRef.trim() && input.rcFitnessDocRef.trim() && input.insuranceDocRef.trim(),
        ),
      },
    });
    return { application, verification, verificationWarning: null };
  } catch (err) {
    const mapped = mapRegistrationError(err);
    return {
      application,
      verification: null,
      verificationWarning: `Application saved (#${application.id.slice(0, 8)}), but verification sync failed: ${mapped.message} You can retry from Verification Status.`,
    };
  }
}

export async function retrySubmitVerification(
  userId: string,
  application: DriverRoleApplicationRow,
  extractedData: Record<string, unknown>,
): Promise<VerificationRecord> {
  try {
    return await driverApiClient.submitVerificationApplication({
      subject_type: 'driver',
      subject_id: userId,
      application_id: application.id,
      extracted_data: extractedData,
    });
  } catch (err) {
    throw mapRegistrationError(err);
  }
}

export async function appealVerificationRecord(recordId: string, appealNote: string): Promise<VerificationRecord> {
  const trimmed = appealNote.trim();
  if (trimmed.length < 5) {
    throw new RegistrationError('validation', 'Appeal explanation must be at least 5 characters.');
  }
  try {
    return await driverApiClient.appealVerification(recordId, trimmed);
  } catch (err) {
    throw mapRegistrationError(err);
  }
}
