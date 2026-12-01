import { isValidE164, normalizePhone } from './emergency';
import type { AmbulanceType } from './trip';

/** Validation for driver and hospital-staff applications. The database re-checks the same limits. */

export type AppStatus = 'pending' | 'approved' | 'rejected';
export const appStatusInfo = (s: AppStatus): { label: string; tone: 'warning' | 'success' | 'emergency'; body: string } =>
  s === 'approved'
    ? { label: 'Approved', tone: 'success', body: 'Your role is active. Sign out and in again if the workspace does not appear.' }
    : s === 'rejected'
      ? { label: 'Not approved', tone: 'emergency', body: 'An administrator did not approve this application. You can apply again with corrected details.' }
      : { label: 'Pending approval', tone: 'warning', body: 'An administrator must verify your details before you can use this workspace.' };

export interface DriverForm { fullName: string; mobile: string; licence: string; registration: string; type: AmbulanceType | '' }
export interface StaffForm { fullName: string; mobile: string; designation: string; department: string; hospitalId: string }

export const normalizeRegistration = (v: string): string => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isValidLicence = (v: string): boolean => /^[A-Za-z0-9][A-Za-z0-9 \-/]{3,28}[A-Za-z0-9]$/.test(v.trim());
export const isValidRegistration = (v: string): boolean => /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$/.test(normalizeRegistration(v));

type Errors<T> = Partial<Record<keyof T, string>>;

function common(f: { fullName: string; mobile: string }, dial: string, errors: Record<string, string>): string {
  if (f.fullName.trim().length < 2 || f.fullName.trim().length > 100) errors.fullName = 'Enter your full name.';
  const phone = normalizePhone(f.mobile, dial);
  if (!isValidE164(phone)) errors.mobile = 'Enter a valid mobile number.';
  return phone;
}

export function validateDriverForm(f: DriverForm, dial: string):
  | { ok: true; payload: { requested_role: 'driver'; full_name: string; mobile: string; licence_number: string; ambulance_registration: string; ambulance_type: AmbulanceType } }
  | { ok: false; errors: Errors<DriverForm> } {
  const errors: Record<string, string> = {};
  const mobile = common(f, dial, errors);
  if (!isValidLicence(f.licence)) errors.licence = 'Enter the driving licence number (5 to 30 letters, digits, - or /).';
  if (!isValidRegistration(f.registration)) errors.registration = 'Enter the ambulance registration, for example KA01AB1234.';
  if (f.type !== 'ALS' && f.type !== 'BLS') errors.type = 'Choose ALS or BLS.';
  if (Object.keys(errors).length || (f.type !== 'ALS' && f.type !== 'BLS')) return { ok: false, errors: errors as Errors<DriverForm> };
  return {
    ok: true,
    payload: {
      requested_role: 'driver', full_name: f.fullName.trim(), mobile,
      licence_number: f.licence.trim(), ambulance_registration: normalizeRegistration(f.registration), ambulance_type: f.type,
    },
  };
}

export function validateStaffForm(f: StaffForm, dial: string):
  | { ok: true; payload: { requested_role: 'hospital_staff'; full_name: string; mobile: string; designation: string; department: string | null; hospital_id: string } }
  | { ok: false; errors: Errors<StaffForm> } {
  const errors: Record<string, string> = {};
  const mobile = common(f, dial, errors);
  if (f.designation.trim().length < 2 || f.designation.trim().length > 80) errors.designation = 'Enter your designation, for example Duty nurse.';
  if (f.department.trim().length > 80) errors.department = 'Department can be 80 characters at most.';
  if (!f.hospitalId) errors.hospitalId = 'Choose your hospital.';
  if (Object.keys(errors).length) return { ok: false, errors: errors as Errors<StaffForm> };
  return {
    ok: true,
    payload: {
      requested_role: 'hospital_staff', full_name: f.fullName.trim(), mobile,
      designation: f.designation.trim(), department: f.department.trim() || null, hospital_id: f.hospitalId,
    },
  };
}
