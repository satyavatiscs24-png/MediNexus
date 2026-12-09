export type AppKind = 'citizen-mobile' | 'driver-mobile' | 'hospital-web' | 'admin-web';

export type AppRole = 'citizen' | 'dispatcher' | 'driver' | 'hospital_staff' | 'admin';

export type HospitalStaffRole =
  | 'hospital_admin'
  | 'emergency_coordinator'
  | 'bed_manager'
  | 'equipment_manager';

export type EmergencyType =
  | 'accident_injury'
  | 'heart_breathing'
  | 'pregnancy'
  | 'burns_fire'
  | 'other_medical';

export type EmergencyPriority = 'critical' | 'high' | 'medium';

export type AmbulanceType = 'ALS' | 'BLS';

export type RequestStatus =
  | 'submitted'
  | 'assigned'
  | 'en_route'
  | 'arrived'
  | 'completed'
  | 'cancelled';

export type DbTripStatus =
  | 'assigned'
  | 'accepted'
  | 'en_route_pickup'
  | 'arrived_pickup'
  | 'patient_onboard'
  | 'en_route_hospital'
  | 'arrived_hospital'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type DriverEmergencyStatus =
  | 'AVAILABLE'
  | 'REQUEST_RECEIVED'
  | 'ACCEPTED'
  | 'EN_ROUTE_TO_PATIENT'
  | 'ARRIVED_AT_PICKUP'
  | 'PATIENT_ONBOARD'
  | 'EN_ROUTE_TO_HOSPITAL'
  | 'ARRIVED_AT_HOSPITAL'
  | 'HANDOFF_COMPLETED'
  | 'COMPLETED'
  | 'CANCELLED';

export type AdmissionStatus =
  | 'incoming'
  | 'acknowledged'
  | 'ambulance_arrived'
  | 'admitted'
  | 'completed';

export type VerificationOutcome = 'verified' | 'needs_review' | 'failed';

export type VerificationStatus = 'pending' | 'verified' | 'needs_review' | 'failed' | 'suspended';

export type EquipmentStatus = 'available' | 'in_use' | 'under_maintenance' | 'out_of_service';

export interface DriverProfile {
  user_id: string;
  full_name: string;
  mobile: string;
  licence_number: string;
  licence_expiry: string | null;
  fitness_cert_expiry: string | null;
  insurance_expiry: string | null;
  ambulance_registration: string;
  ambulance_type: AmbulanceType;
  verification_status: VerificationStatus;
  is_online: boolean;
  is_suspended: boolean;
  suspended_reason: string | null;
  latitude: number | null;
  longitude: number | null;
  location_source: 'gps' | 'demo' | null;
  location_updated_at: string | null;
  approved_at: string | null;
}

export interface AmbulanceRecord {
  id: string;
  driver_id: string | null;
  registration: string;
  ambulance_type: AmbulanceType;
  vehicle_model: string | null;
  fitness_expiry: string | null;
  insurance_expiry: string | null;
  verification_status: VerificationStatus;
  is_demo: boolean;
}

export interface DriverOffer {
  emergency_id: string;
  trip_id?: string | null;
  reference: string;
  emergency_type: EmergencyType;
  priority: EmergencyPriority;
  pickup_address: string;
  latitude: number;
  longitude: number;
  distance_km: number;
  eta_minutes: number;
  expires_at: string;
  offer_status: string;
  assignment_source?: 'driver_claim' | 'dispatcher';
  suggested_hospital_name?: string | null;
}

export interface DriverTripSummary {
  trip_id: string;
  request_id: string;
  reference: string;
  emergency_type: EmergencyType;
  priority: EmergencyPriority;
  pickup_address: string;
  latitude: number | null;
  longitude: number | null;
  request_status: RequestStatus;
  trip_status: DbTripStatus;
  driver_status: DriverEmergencyStatus;
  assignment_source: 'dispatcher' | 'driver_claim';
  hospital_id: string | null;
  hospital_name: string | null;
  hospital_address?: string | null;
  hospital_latitude?: number | null;
  hospital_longitude?: number | null;
  eta_minutes: number | null;
  admission_status: AdmissionStatus | null;
  patient_name: string | null;
  patient_age: number | null;
  contact_phone: string | null;
  notes: string | null;
  assigned_at: string;
  accepted_at: string | null;
  arrived_pickup_at: string | null;
  patient_onboard_at: string | null;
  en_route_hospital_at: string | null;
  arrived_hospital_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
}

export interface DriverUsageSummary {
  todays_trips: number;
  completed_trips: number;
  cancelled_trips: number;
  estimated_distance_km: number;
  duty_minutes: number;
  acceptance_rate_pct: number;
  earnings_display: '—';
}

export interface EquipmentChecklistPayload {
  oxygen_ready: boolean;
  defibrillator_ready: boolean;
  stretcher_ready: boolean;
  first_aid_ready: boolean;
  suction_ready: boolean;
  monitor_ready: boolean;
  notes?: string | null;
}

export interface EquipmentChecklistRecord extends EquipmentChecklistPayload {
  id: string;
  driver_id: string;
  checked_at: string;
}

export type VehicleIssueCategory = 'engine' | 'tires' | 'oxygen_system' | 'electrical' | 'medical_gear' | 'other';
export type VehicleIssueSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface VehicleIssuePayload {
  category: VehicleIssueCategory;
  severity: VehicleIssueSeverity;
  description: string;
}

export interface VehicleIssueRecord extends VehicleIssuePayload {
  id: string;
  driver_id: string;
  status: 'open' | 'acknowledged' | 'resolved';
  created_at: string;
}

export interface PublicHospitalAvailability {
  hospital_id: string;
  is_readiness_confirmed: boolean;
  acceptance_status: 'unconfirmed' | 'accepting' | 'limited' | 'diverting';
  ed_available: boolean;
  icu_ready: boolean;
  oxygen_ready: boolean;
  equipment_ready: boolean;
  temporary_overload: boolean;
  readiness_updated_at: string | null;
  available_equipment_categories: string[];
}

export interface HospitalSpecialistSummary {
  id: string;
  doctor_name: string;
  specialization: string;
  is_present: boolean;
  availability_date: string | null;
  attendance_source: 'manual' | 'biometric';
  updated_at: string | null;
}

export interface HospitalEquipmentSummary {
  id: string;
  name: string;
  category: string;
  total_qty: number;
  available_qty: number;
  status: EquipmentStatus;
  updated_at?: string | null;
}

export interface HospitalChoiceItem extends PublicHospitalAvailability {
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  operating_hours?: string | null;
  verification_status?: VerificationStatus;
  is_accepting_emergencies?: boolean;
  general_available?: number;
  emergency_available?: number;
  icu_available?: number;
  total_available_beds?: number;
  doctors_available?: number;
  capacity_updated_at?: string | null;
  available_equipment?: HospitalEquipmentSummary[];
  specialists?: HospitalSpecialistSummary[];
}

export interface CorridorRouteResponse {
  source: 'osrm' | 'fallback';
  distance_meters: number;
  duration_seconds: number;
  points: Array<{ latitude: number; longitude: number }>;
}

export interface SharedEmergencyRecord {
  id: string;
  reference: string;
  user_id: string;
  driver_id: string | null;
  ambulance_id: string | null;
  hospital_id: string | null;
  emergency_type: EmergencyType;
  priority: EmergencyPriority;
  request_status: RequestStatus;
  trip_status: DbTripStatus | null;
  driver_status: DriverEmergencyStatus;
  admission_status: AdmissionStatus | null;
  pickup_address: string;
  latitude: number | null;
  longitude: number | null;
  eta_minutes: number | null;
  driver_first_name: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  hospital_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface HospitalBedBreakdown {
  hospital_id: string;
  general_total: number;
  general_available: number;
  general_occupied: number;
  emergency_total: number;
  emergency_available: number;
  emergency_occupied: number;
  icu_total: number;
  icu_available: number;
  icu_occupied: number;
  isolation_total: number;
  isolation_available: number;
  isolation_occupied: number;
  pediatric_total: number;
  pediatric_available: number;
  pediatric_occupied: number;
  temporarily_unavailable_beds: number;
  data_source: 'manual_demo' | 'verified_integration';
  updated_at: string | null;
  updated_by_name: string | null;
}

export interface HospitalEquipmentItem {
  id: string;
  hospital_id: string;
  name: string;
  category:
    | 'ventilator'
    | 'oxygen'
    | 'cardiac_monitor'
    | 'defibrillator'
    | 'stretcher'
    | 'wheelchair'
    | 'emergency_kit'
    | 'other';
  total_qty: number;
  available_qty: number;
  in_use_qty: number;
  out_of_service_qty: number;
  status: EquipmentStatus;
  updated_by_name: string | null;
  updated_at: string;
}

export interface HospitalReadinessState {
  hospital_id: string;
  ed_available: boolean;
  doctors_available: number;
  nurses_available: number;
  icu_ready: boolean;
  oxygen_ready: boolean;
  equipment_ready: boolean;
  temporary_overload: boolean;
  acceptance_status: 'unconfirmed' | 'accepting' | 'limited' | 'diverting';
  notes: string | null;
  updated_at: string;
}

export interface HospitalStaffProfile {
  user_id: string;
  hospital_id: string;
  full_name: string;
  mobile: string | null;
  designation: string;
  department: string | null;
  staff_role: HospitalStaffRole;
  is_active: boolean;
  can_manage_availability: boolean;
}

export interface HospitalProfileRecord {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  registration_number?: string | null;
  verification_status: VerificationStatus;
  is_accepting_emergencies: boolean;
  is_demo: boolean;
  operating_hours?: string | null;
  departments?: string[];
  availability_reason?: string | null;
  availability_updated_at?: string | null;
}

export interface EquipmentMaintenanceRecord {
  id: string;
  equipment_id: string;
  hospital_id: string;
  action: 'inspection' | 'repair' | 'calibration' | 'restocked' | 'marked_out_of_service';
  notes: string | null;
  performed_by: string | null;
  performed_at: string;
}

export interface HospitalRequestItem {
  response_id: string;
  emergency_id: string;
  reference: string;
  response_status: 'notified' | 'reviewing' | 'accepted' | 'declined' | 'redirected';
  is_selected: boolean;
  suggested_hospital_id: string | null;
  decline_reason: string | null;
  notified_at: string;
  responded_at: string | null;
  emergency_type: EmergencyType;
  priority: EmergencyPriority;
  request_status: RequestStatus;
  driver_status: DriverEmergencyStatus | null;
  admission_status: AdmissionStatus | null;
  pickup_address: string;
  latitude: number | null;
  longitude: number | null;
  patient_name: string;
  patient_age: number | null;
  notes: string | null;
  eta_minutes: number | null;
  driver_first_name: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  last_known_location: Partial<DriverLocationUpdate> | null;
  created_at: string;
  updated_at: string;
}

export interface HospitalIncomingTrip {
  trip_id: string;
  request_id: string;
  emergency_id: string;
  reference: string;
  emergency_type: EmergencyType;
  priority: EmergencyPriority;
  patient_name: string;
  patient_age: number | null;
  notes: string | null;
  pickup_address: string;
  driver_first_name: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  request_status: RequestStatus;
  driver_status: DriverEmergencyStatus | null;
  admission_status: AdmissionStatus | null;
  eta_minutes: number | null;
  last_known_location: Partial<DriverLocationUpdate> | null;
  updated_at?: string;
}

export interface HospitalNotificationItem {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  emergency_id?: string | null;
  request_id?: string | null;
  read_at: string | null;
  created_at: string;
}

export interface HospitalDashboardData {
  hospital: HospitalProfileRecord;
  staff: HospitalStaffProfile;
  staff_roster: HospitalStaffProfile[];
  capacity: HospitalBedBreakdown;
  readiness: HospitalReadinessState;
  equipment: HospitalEquipmentItem[];
  maintenance_records: EquipmentMaintenanceRecord[];
  requests: HospitalRequestItem[];
  incoming_trips: HospitalIncomingTrip[];
  notifications: HospitalNotificationItem[];
  redirect_hospitals: Array<{
    id: string;
    name: string;
    city: string | null;
    is_accepting_emergencies: boolean;
    is_demo: boolean;
  }>;
  stats: Record<string, unknown>;
  capabilities: {
    staff_roster_scope: string;
    bed_model: string;
    realtime_mode: string;
    privacy_redaction: string;
  };
}

export interface DriverLocationUpdate {
  emergency_id: string;
  driver_id: string;
  latitude: number;
  longitude: number;
  heading?: number | null;
  speed_kmh?: number | null;
  source: 'gps' | 'demo';
  recorded_at: string;
}

export interface VerificationRecord {
  id: string;
  subject_type: 'hospital' | 'driver' | 'ambulance' | 'equipment';
  subject_id: string | null;
  application_id: string | null;
  extracted_data: Record<string, string | number | boolean | null>;
  checks: Array<{ key: string; label: string; passed: boolean; detail: string }>;
  ai_confidence: number | null;
  outcome: VerificationOutcome;
  reviewer_decision: 'approved' | 'rejected' | 'appeal_requested' | null;
  reviewer_note: string | null;
  appeal_note: string | null;
  created_at: string;
}

export interface AdminVerificationQueueItem {
  record_id: string | null;
  subject_type: 'hospital' | 'driver' | 'ambulance' | 'equipment';
  subject_id: string | null;
  application_id: string | null;
  submitted_by: string | null;
  applicant_name: string;
  applicant_mobile: string | null;
  requested_role: string | null;
  application_status: string;
  driver_verification_status: VerificationStatus | null;
  driver_suspended: boolean;
  licence_number: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  extracted_data: Record<string, string | number | boolean | null>;
  checks: Array<{ key: string; label: string; passed: boolean; detail: string }>;
  advisory_checks: Array<{ key: string; label: string; passed: boolean; detail: string }>;
  advisory_note: string;
  ai_confidence: number | null;
  outcome: VerificationOutcome;
  reviewer_decision: 'approved' | 'rejected' | 'appeal_requested' | null;
  reviewer_note: string | null;
  appeal_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  verification_sync_missing: boolean;
}

export interface AuditLogEntry {
  id: number | string;
  actor_id: string | null;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export const DB_TRIP_TO_DRIVER_STATUS: Record<DbTripStatus, DriverEmergencyStatus> = {
  assigned: 'REQUEST_RECEIVED',
  accepted: 'ACCEPTED',
  en_route_pickup: 'EN_ROUTE_TO_PATIENT',
  arrived_pickup: 'ARRIVED_AT_PICKUP',
  patient_onboard: 'PATIENT_ONBOARD',
  en_route_hospital: 'EN_ROUTE_TO_HOSPITAL',
  arrived_hospital: 'ARRIVED_AT_HOSPITAL',
  completed: 'COMPLETED',
  rejected: 'CANCELLED',
  cancelled: 'CANCELLED',
};
