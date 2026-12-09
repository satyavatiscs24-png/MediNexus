import type {
  AppKind,
  AppRole,
  DriverEmergencyStatus,
  HospitalBedBreakdown,
  HospitalEquipmentItem,
  HospitalStaffRole,
} from '../../shared-types/src';

export const isValidE164Phone = (phone: string): boolean => /^\+[0-9]{8,15}$/.test(phone.trim());

export function normalizePhone(raw: string, defaultDialCode = '+91'): string {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  return `${defaultDialCode}${cleaned.replace(/^0+/, '')}`;
}

export function validateBedCounts(
  beds: Pick<
    HospitalBedBreakdown,
    | 'general_total'
    | 'general_available'
    | 'general_occupied'
    | 'emergency_total'
    | 'emergency_available'
    | 'emergency_occupied'
    | 'icu_total'
    | 'icu_available'
    | 'icu_occupied'
    | 'isolation_total'
    | 'isolation_available'
    | 'isolation_occupied'
    | 'pediatric_total'
    | 'pediatric_available'
    | 'pediatric_occupied'
  >,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const categories = ['general', 'emergency', 'icu', 'isolation', 'pediatric'] as const;
  for (const cat of categories) {
    const total = beds[`${cat}_total`];
    const avail = beds[`${cat}_available`];
    const occ = beds[`${cat}_occupied`];
    if (total < 0 || avail < 0 || occ < 0) {
      errors.push(`${cat} bed counts cannot be negative.`);
    }
    if (avail + occ > total) {
      errors.push(`${cat} available + occupied (${avail + occ}) exceeds total (${total}).`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateEquipmentCounts(
  item: Pick<HospitalEquipmentItem, 'name' | 'total_qty' | 'available_qty' | 'in_use_qty' | 'out_of_service_qty'>,
): { valid: boolean; error: string | null } {
  if (item.total_qty < 0 || item.available_qty < 0 || item.in_use_qty < 0 || item.out_of_service_qty < 0) {
    return { valid: false, error: `${item.name}: quantities cannot be negative.` };
  }
  const used = item.available_qty + item.in_use_qty + item.out_of_service_qty;
  if (used > item.total_qty) {
    return { valid: false, error: `${item.name}: available + in use + out of service (${used}) exceeds total (${item.total_qty}).` };
  }
  return { valid: true, error: null };
}

export function isBedDataStale(updatedAtIso: string | null, thresholdMinutes = 120, nowMs = Date.now()): boolean {
  if (!updatedAtIso) return true;
  const parsed = Date.parse(updatedAtIso);
  if (Number.isNaN(parsed)) return true;
  return (nowMs - parsed) / 60000 > thresholdMinutes;
}

const VALID_DRIVER_TRANSITIONS: Record<DriverEmergencyStatus, readonly DriverEmergencyStatus[]> = {
  AVAILABLE: ['REQUEST_RECEIVED'],
  REQUEST_RECEIVED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['EN_ROUTE_TO_PATIENT', 'CANCELLED'],
  EN_ROUTE_TO_PATIENT: ['ARRIVED_AT_PICKUP', 'CANCELLED'],
  ARRIVED_AT_PICKUP: ['PATIENT_ONBOARD', 'CANCELLED'],
  PATIENT_ONBOARD: ['EN_ROUTE_TO_HOSPITAL'],
  EN_ROUTE_TO_HOSPITAL: ['ARRIVED_AT_HOSPITAL'],
  ARRIVED_AT_HOSPITAL: ['HANDOFF_COMPLETED', 'COMPLETED'],
  HANDOFF_COMPLETED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionDriverStatus(from: DriverEmergencyStatus, to: DriverEmergencyStatus): boolean {
  return VALID_DRIVER_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Strict least-privilege app access boundary.
 * Dispatchers NEVER automatically gain admin privileges, and each standalone app checks its exact role.
 */
export function canAccessApp(roles: readonly AppRole[], app: AppKind): boolean {
  switch (app) {
    case 'citizen-mobile':
      return roles.includes('citizen');
    case 'driver-mobile':
      return roles.includes('driver');
    case 'hospital-web':
      return roles.includes('hospital_staff');
    case 'admin-web':
      return roles.includes('admin');
  }
}

export function canStaffManage(
  staffRole: HospitalStaffRole,
  capability: 'beds' | 'equipment' | 'readiness' | 'triage' | 'staff',
): boolean {
  if (staffRole === 'hospital_admin') return true;
  if (capability === 'beds') return staffRole === 'bed_manager' || staffRole === 'emergency_coordinator';
  if (capability === 'equipment') return staffRole === 'equipment_manager' || staffRole === 'emergency_coordinator';
  if (capability === 'readiness' || capability === 'triage') return staffRole === 'emergency_coordinator';
  return false;
}
