import type {
  AdminVerificationQueueItem,
  AuditLogEntry,
  CorridorRouteResponse,
  DriverEmergencyStatus,
  DriverLocationUpdate,
  DriverOffer,
  DriverProfile,
  DriverTripSummary,
  EquipmentChecklistPayload,
  EquipmentChecklistRecord,
  EquipmentMaintenanceRecord,
  HospitalBedBreakdown,
  HospitalChoiceItem,
  HospitalDashboardData,
  HospitalEquipmentItem,
  HospitalNotificationItem,
  HospitalReadinessState,
  PublicHospitalAvailability,
  SharedEmergencyRecord,
  VehicleIssuePayload,
  VehicleIssueRecord,
  VerificationRecord,
} from '../../shared-types/src';

export interface ApiClientConfig {
  baseUrl: string;
  getToken: () => Promise<string | null> | string | null;
}

export function buildTrackingWsUrl(baseUrl: string, emergencyId: string, token: string): string {
  const normalized = baseUrl.replace(/\/+$/, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const qs = new URLSearchParams({ token });
  return `${normalized}/ws/tracking/${encodeURIComponent(emergencyId)}?${qs.toString()}`;
}

export function buildRoleAlertsWsUrl(baseUrl: string, channel: string, token: string): string {
  const normalized = baseUrl.replace(/\/+$/, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const qs = new URLSearchParams({ token });
  return `${normalized}/ws/alerts/${encodeURIComponent(channel)}?${qs.toString()}`;
}

export class LifeSaverApiClient {
  constructor(private readonly cfg: ApiClientConfig) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.cfg.getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${this.cfg.baseUrl.replace(/\/+$/, '')}${path}`, {
      ...init,
      headers,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LifeSaver API ${res.status}: ${text || res.statusText}`);
    }
    return (await res.json()) as T;
  }

  health() {
    return this.request<{ status: string; service: string; version: string }>('/health');
  }

  getEmergencySnapshot(emergencyId: string) {
    return this.request<SharedEmergencyRecord>(`/api/v1/emergencies/${encodeURIComponent(emergencyId)}`);
  }

  pushDriverLocation(update: DriverLocationUpdate) {
    return this.request<{ ok: boolean; recorded_at: string }>('/api/v1/driver/location', {
      method: 'POST',
      body: JSON.stringify(update),
    });
  }

  driverSetAvailability(payload: {
    is_online: boolean;
    latitude?: number | null;
    longitude?: number | null;
    source?: 'gps' | 'demo';
  }) {
    return this.request<DriverProfile>('/api/v1/driver/availability', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  driverListOffers() {
    return this.request<{ offers: DriverOffer[] }>('/api/v1/driver/offers');
  }

  driverListTrips() {
    return this.request<{ trips: DriverTripSummary[] }>('/api/v1/driver/trips');
  }

  driverRespondEmergency(emergencyId: string, payload: { accept: boolean; reason?: string | null }) {
    return this.request<SharedEmergencyRecord & { claimed: boolean }>(
      `/api/v1/driver/emergencies/${encodeURIComponent(emergencyId)}/respond`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  }

  driverAdvanceStatus(
    emergencyId: string,
    payload: {
      next_status: DriverEmergencyStatus;
      hospital_id?: string | null;
      eta_minutes?: number | null;
      reason?: string | null;
    },
  ) {
    return this.request<SharedEmergencyRecord>(
      `/api/v1/driver/emergencies/${encodeURIComponent(emergencyId)}/status`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  }

  driverSubmitEquipmentCheck(payload: EquipmentChecklistPayload) {
    return this.request<EquipmentChecklistRecord>('/api/v1/driver/equipment-check', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  driverReportIssue(payload: VehicleIssuePayload) {
    return this.request<VehicleIssueRecord>('/api/v1/driver/vehicle-issues', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  listPublicHospitalAvailability(hospitalId?: string) {
    const q = hospitalId ? `?hospital_id=${encodeURIComponent(hospitalId)}` : '';
    return this.request<{ hospitals: PublicHospitalAvailability[] }>(`/api/v1/hospitals/public-availability${q}`);
  }

  listHospitalChoices() {
    return this.request<{ hospitals: HospitalChoiceItem[] }>('/api/v1/hospitals/choices');
  }

  getCorridorRoute(originLat: number, originLon: number, destLat: number, destLon: number) {
    const qs = new URLSearchParams({
      origin_lat: String(originLat),
      origin_lon: String(originLon),
      dest_lat: String(destLat),
      dest_lon: String(destLon),
    });
    return this.request<CorridorRouteResponse>(`/api/routing/corridor?${qs.toString()}`);
  }

  submitVerificationApplication(payload: {
    subject_type: 'hospital' | 'driver' | 'ambulance' | 'equipment';
    subject_id?: string | null;
    application_id: string;
    extracted_data: Record<string, unknown>;
  }) {
    return this.request<VerificationRecord>('/api/v1/verification/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  appealVerification(recordId: string, appealNote: string) {
    return this.request<VerificationRecord>(`/api/v1/verification/${encodeURIComponent(recordId)}/appeal`, {
      method: 'POST',
      body: JSON.stringify({ appeal_note: appealNote }),
    });
  }

  hospitalUpdateBeds(hospitalId: string, beds: HospitalBedBreakdown) {
    return this.request<HospitalBedBreakdown>(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/beds`, {
      method: 'PUT',
      body: JSON.stringify(beds),
    });
  }

  hospitalUpdateEquipment(hospitalId: string, item: Omit<HospitalEquipmentItem, 'id' | 'updated_at'> & { id?: string }) {
    return this.request<HospitalEquipmentItem>(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/equipment`, {
      method: 'PUT',
      body: JSON.stringify(item),
    });
  }

  hospitalUpdateReadiness(hospitalId: string, readiness: Omit<HospitalReadinessState, 'updated_at'>) {
    return this.request<HospitalReadinessState>(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/readiness`, {
      method: 'PUT',
      body: JSON.stringify(readiness),
    });
  }

  hospitalGetDashboard() {
    return this.request<HospitalDashboardData>('/api/v1/hospital/dashboard');
  }

  hospitalRespondEmergency(
    emergencyId: string,
    payload: { accept: boolean; reason?: string | null; suggested_hospital_id?: string | null },
  ) {
    return this.request<SharedEmergencyRecord>(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/respond`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  hospitalAcknowledgeEmergency(emergencyId: string) {
    return this.request<SharedEmergencyRecord>(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/acknowledge`, {
      method: 'POST',
    });
  }

  hospitalAdvanceAdmission(
    emergencyId: string,
    action: 'acknowledge' | 'mark_arrived' | 'admit' | 'complete' | 'admit_and_complete',
  ) {
    return this.request<SharedEmergencyRecord>(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/admission`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }

  hospitalSetAvailability(hospitalId: string, payload: { is_accepting_emergencies: boolean; reason?: string | null }) {
    return this.request<Record<string, unknown>>(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/availability`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  hospitalLogMaintenance(
    hospitalId: string,
    equipmentId: string,
    payload: { action: EquipmentMaintenanceRecord['action']; notes?: string | null },
  ) {
    return this.request<EquipmentMaintenanceRecord>(
      `/api/v1/hospital/${encodeURIComponent(hospitalId)}/equipment/${encodeURIComponent(equipmentId)}/maintenance`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  }

  hospitalMarkNotificationRead(notificationId: string) {
    return this.request<HospitalNotificationItem>(
      `/api/v1/hospital/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'PATCH' },
    );
  }

  evaluateVerification(payload: {
    subject_type: 'hospital' | 'driver' | 'ambulance' | 'equipment';
    subject_id?: string | null;
    application_id?: string | null;
    submitted_fields: Record<string, string | number | boolean | null>;
  }) {
    return this.request<VerificationRecord>('/api/v1/admin/verification/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  adminListVerifications(outcome?: 'needs_review' | 'verified' | 'failed') {
    const q = outcome ? `?outcome=${encodeURIComponent(outcome)}` : '';
    return this.request<{ items: AdminVerificationQueueItem[] }>(`/api/v1/admin/verifications${q}`);
  }

  adminDecideVerification(
    recordId: string,
    payload: { decision: 'approved' | 'rejected' | 'appeal_requested'; note?: string | null },
  ) {
    return this.request<VerificationRecord>(`/api/v1/admin/verification/${encodeURIComponent(recordId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  adminDecideApplication(
    applicationId: string,
    payload: { decision: 'approved' | 'rejected'; note?: string | null },
  ) {
    return this.request<Record<string, unknown>>(`/api/v1/admin/applications/${encodeURIComponent(applicationId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  adminAuditLogs() {
    return this.request<{ logs: AuditLogEntry[] }>('/api/v1/admin/audit-logs');
  }
}
