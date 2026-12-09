import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildBedDraftFromCapacity,
  buildBedTilesForCategory,
  buildPreparationDraft,
  buildRegistrationPayload,
  canEnterHospitalDashboard,
  classifyRegistrationStatus,
  computeCapacityStatsFromCapacity,
  evaluateHospitalReadinessPrerequisites,
  isTrackingStale,
  sanitizeTelHref,
  summarizeMedicalFieldState,
  adjustBedDraftField,
  formatLocationBadge,
  getHospitalRoleCapabilities,
  getNextAdmissionActions,
  getResendCooldownRemainingSeconds,
  inferRequiredResources,
  maskEmailAddress,
  normalizeDashboardData,
  validateBedPayload,
  validateEquipmentPayload,
  validateOtpCode,
  validateRegistrationStep1,
  validateRegistrationStep2,
  validateRegistrationStep3,
} from '../src/state.js';
import { HospitalApiClient } from '../src/api.js';
import { renderBedStatusChartHtml, renderIcuDonutSvg, renderTrackingMapSvg } from '../src/charts.js';

test('role capabilities enforce 007 least-privilege boundaries', () => {
  const bedMgr = getHospitalRoleCapabilities('bed_manager', false);
  assert.equal(bedMgr.canManageBeds, true);
  assert.equal(bedMgr.canManageEquipment, false);
  assert.equal(bedMgr.canRespondRequests, false);
  assert.equal(bedMgr.canToggleAccepting, false);

  const eqMgr = getHospitalRoleCapabilities('equipment_manager', false);
  assert.equal(eqMgr.canManageEquipment, true);
  assert.equal(eqMgr.canManageBeds, false);
  assert.equal(eqMgr.canManageReadiness, false);

  const coordNoToggle = getHospitalRoleCapabilities('emergency_coordinator', false);
  assert.equal(coordNoToggle.canRespondRequests, true);
  assert.equal(coordNoToggle.canToggleAccepting, false);

  const admin = getHospitalRoleCapabilities('hospital_admin', true);
  assert.equal(admin.canToggleAccepting, true);
  assert.equal(admin.canManageReadiness, true);
});

test('validateBedPayload rejects negative counts and available+occupied > total', () => {
  const bad = validateBedPayload({
    general_total: 10,
    general_available: 6,
    general_occupied: 5,
    emergency_total: 4,
    emergency_available: 2,
    emergency_occupied: 2,
    icu_total: 4,
    icu_available: 1,
    icu_occupied: 3,
  });
  assert.equal(bad.valid, false);
  assert.match(bad.errors[0], /exceeds total/i);

  const ok = validateBedPayload({
    general_total: 10,
    general_available: 4,
    general_occupied: 5,
    emergency_total: 4,
    emergency_available: 2,
    emergency_occupied: 2,
    icu_total: 4,
    icu_available: 1,
    icu_occupied: 3,
    isolation_total: 2,
    isolation_available: 1,
    isolation_occupied: 1,
    pediatric_total: 4,
    pediatric_available: 2,
    pediatric_occupied: 2,
    temporarily_unavailable_beds: 1,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.payload.temporarily_unavailable_beds, 1);
});

test('validateEquipmentPayload checks totals and name bounds', () => {
  const bad = validateEquipmentPayload({
    name: 'Ventilator',
    category: 'ventilator',
    total_qty: 5,
    available_qty: 3,
    in_use_qty: 2,
    out_of_service_qty: 1,
  });
  assert.equal(bad.valid, false);

  const good = validateEquipmentPayload({
    name: 'Transport Monitor',
    category: 'cardiac_monitor',
    total_qty: 6,
    available_qty: 4,
    in_use_qty: 1,
    out_of_service_qty: 1,
    status: 'available',
  });
  assert.equal(good.valid, true);
  assert.equal(good.payload.available_qty, 4);
});

test('admission transitions match PostgreSQL ls_admission_step_ok', () => {
  assert.deepEqual(
    getNextAdmissionActions({ admission_status: 'incoming', request_status: 'assigned' }).map((a) => a.action),
    ['acknowledge'],
  );
  assert.deepEqual(
    getNextAdmissionActions({ admission_status: 'acknowledged', driver_status: 'ARRIVED_AT_HOSPITAL', request_status: 'arrived' }).map((a) => a.action),
    ['admit', 'admit_and_complete'],
  );
  assert.deepEqual(
    getNextAdmissionActions({ admission_status: 'admitted', request_status: 'arrived' }).map((a) => a.action),
    ['complete'],
  );
  assert.deepEqual(
    getNextAdmissionActions({ admission_status: 'completed', request_status: 'completed' }),
    [],
  );
});

test('bed tiles and tracking labels preserve honesty and demo markers', () => {
  const grid = buildBedTilesForCategory({ icu_total: 6, icu_available: 2, icu_occupied: 3 }, 'icu');
  assert.equal(grid.tiles.length, 6);
  assert.equal(grid.tiles.filter((t) => t.state === 'available').length, 2);
  assert.equal(grid.tiles.filter((t) => t.state === 'occupied').length, 3);
  assert.equal(grid.tiles.filter((t) => t.state === 'unavailable').length, 1);

  assert.equal(formatLocationBadge({ latitude: 12.97, longitude: 77.59, source: 'demo' }).isSimulated, true);
  assert.equal(formatLocationBadge({ latitude: 12.97, longitude: 77.59, source: 'gps' }).label, 'Live Device GPS');

  const chips = inferRequiredResources({ emergency_type: 'heart_breathing', priority: 'critical' });
  assert.ok(chips.includes('ICU / ER Bed'));

  assert.match(renderIcuDonutSvg(75, 12, 16), /75%/);
  assert.match(renderBedStatusChartHtml({ general_total: 10, general_available: 4, general_occupied: 6 }), /General Beds/);
  assert.match(
    renderTrackingMapSvg(
      { name: 'Demo City General', latitude: 12.9716, longitude: 77.5946 },
      [{ trip_id: 't1', emergency_id: 'e1', reference: 'LS-1001', last_known_location: { latitude: 12.975, longitude: 77.599, source: 'demo' } }],
      'e1',
    ),
    /Demo Simulated GPS/,
  );
});

test('multi-step hospital registration validators enforce complete facility, license, and admin fields', () => {
  const s1Bad = validateRegistrationStep1({ hospital_name: 'A', address: '12', city: '', state: '', pin_code: '12', official_phone: '999', official_email: 'bad', latitude: '12.9', longitude: '' });
  assert.equal(s1Bad.valid, false);
  assert.ok(s1Bad.errors.length >= 4);

  const s1Good = validateRegistrationStep1({
    hospital_name: 'St. Theresa Hospital',
    address: '42 Richmond Road',
    city: 'Bengaluru',
    state: 'Karnataka',
    pin_code: '560025',
    official_phone: '+918044441122',
    official_email: 'intake@sttheresa.org',
    website: 'https://sttheresa.org',
    latitude: '12.97',
    longitude: '77.60',
  });
  assert.equal(s1Good.valid, true);

  assert.equal(validateRegistrationStep2({ registration_number: 'KA1', issuing_authority: '', certificate_doc_ref: '' }).valid, false);
  assert.equal(validateRegistrationStep2({ registration_number: 'KA-KPME-2026', issuing_authority: 'KPME', certificate_doc_ref: 'doc.pdf' }).valid, true);

  assert.equal(validateRegistrationStep3({ admin_full_name: 'Dr', admin_email: 'bad', admin_mobile: '123', password: 'short', confirm_password: 'other' }).valid, false);
  assert.equal(validateRegistrationStep3({ admin_full_name: 'Dr. Nair', admin_email: 'nair@sttheresa.org', admin_mobile: '+919845098450', password: 'StrongPassword!1', confirm_password: 'StrongPassword!1' }).valid, true);

  const built = buildRegistrationPayload({
    hospital_name: ' St. Theresa Hospital ',
    hospital_type: 'multi_specialty',
    address: '42 Richmond Road',
    city: 'Bengaluru',
    state: 'Karnataka',
    pin_code: '560025',
    official_phone: '+918044441122',
    official_email: 'INTAKE@sttheresa.org',
    registration_number: 'ka-kpme-2026',
    issuing_authority: 'KPME',
    certificate_doc_ref: 'doc.pdf',
    admin_full_name: 'Dr. Nair',
    admin_email: 'NAIR@sttheresa.org',
    admin_mobile: '+919845098450',
    password: 'StrongPassword!1',
    confirm_password: 'StrongPassword!1',
    confirmed_accurate: true,
  });
  assert.equal(built.registration_number, 'KA-KPME-2026');
  assert.equal(built.admin_email, 'nair@sttheresa.org');
  assert.equal(built.confirmed_accurate, true);
});

test('canEnterHospitalDashboard and normalizeDashboardData block unverified/mismatched sessions and sanitize nulls', () => {
  assert.equal(canEnterHospitalDashboard(null), false);
  assert.equal(
    canEnterHospitalDashboard({
      hospital: { id: 'h1', verification_status: 'pending' },
      staff: { user_id: 'u1', hospital_id: 'h1', staff_role: 'hospital_admin', is_active: true },
    }),
    false,
  );
  assert.equal(
    canEnterHospitalDashboard({
      hospital: { id: 'h1', verification_status: 'verified' },
      staff: { user_id: 'u1', hospital_id: 'h2', staff_role: 'hospital_admin', is_active: true },
    }),
    false,
  );
  assert.equal(
    canEnterHospitalDashboard({
      hospital: { id: 'h1', verification_status: 'verified' },
      staff: { user_id: 'u1', hospital_id: 'h1', staff_role: 'citizen', is_active: true },
    }),
    false,
  );
  assert.equal(
    canEnterHospitalDashboard({
      hospital: { id: 'h1', verification_status: 'verified' },
      staff: { user_id: 'u1', hospital_id: 'h1', staff_role: 'hospital_admin', is_active: true },
    }),
    true,
  );

  const normalized = normalizeDashboardData({
    hospital: { id: 'h1', departments: '{Emergency,ICU}', verification_status: 'verified' },
    staff: { user_id: 'u1', hospital_id: 'h1', staff_role: 'hospital_admin', is_active: true },
    capacity: { general_total: null, icu_available: '2' },
    equipment: [{ id: 'e1', name: null, category: null, status: null, total_qty: null }],
    requests: [{ emergency_id: 'r1', response_status: null, priority: null }],
    incoming_trips: [{ emergency_id: 't1', admission_status: null }],
  });
  assert.deepEqual(normalized.hospital.departments, ['Emergency', 'ICU']);
  assert.equal(normalized.capacity.general_total, 0);
  assert.equal(normalized.capacity.icu_available, 2);
  assert.equal(normalized.equipment[0].status, 'available');
  assert.equal(normalized.equipment[0].category, 'other');
  assert.equal(normalized.requests[0].response_status, 'notified');
  assert.equal(normalized.incoming_trips[0].admission_status, 'incoming');
});

test('OTP helpers mask email, validate 6-digit codes, and compute resend cooldown', () => {
  assert.equal(maskEmailAddress('admin@citycare.org'), 'ad***@citycare.org');
  assert.equal(maskEmailAddress('a@hospital.in'), '*@hospital.in');
  assert.equal(maskEmailAddress('invalid'), 'your registered email');

  assert.equal(validateOtpCode('123456').valid, true);
  assert.equal(validateOtpCode(' 123 456 ').normalized, '123456');
  assert.equal(validateOtpCode('12345').valid, false);
  assert.equal(validateOtpCode('12ab56').valid, false);

  assert.equal(getResendCooldownRemainingSeconds(100_000, 75_500), 25);
  assert.equal(getResendCooldownRemainingSeconds(100_000, 100_001), 0);
});

test('HospitalApiClient.verifyEmailOtp verifies signup OTP cleanly and does not auto-grant dashboard access', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          access_token: 'anon_verified_jwt',
          refresh_token: 'refresh_123',
          expires_in: 3600,
          user: { id: 'usr-1', email: 'admin@citycare.org', email_confirmed_at: '2026-12-03T12:00:00Z' },
        };
      },
    };
  };

  const client = new HospitalApiClient(
    () => ({
      supabaseUrl: 'https://demo-project.supabase.co',
      supabaseAnonKey: 'sb_publishable_demo_only',
      apiUrl: 'http://127.0.0.1:8000',
    }),
    () => null,
    () => {},
    fakeFetch,
  );

  const res = await client.verifyEmailOtp(' ADMIN@citycare.org ', '482 910');
  assert.equal(res.verified, true);
  assert.equal(res.user.email, 'admin@citycare.org');
  assert.equal(res.session.accessToken, 'anon_verified_jwt');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://demo-project.supabase.co/auth/v1/verify');
  assert.equal(calls[0].init.headers.apikey, 'sb_publishable_demo_only');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    type: 'signup',
    email: 'admin@citycare.org',
    token: '482910',
  });
});

test('HospitalApiClient.verifyEmailOtp and resendConfirmationEmail handle invalid, expired, used OTP, and cooldown errors', async () => {
  const mkClient = (status, payload) =>
    new HospitalApiClient(
      () => ({
        supabaseUrl: 'https://demo-project.supabase.co',
        supabaseAnonKey: 'sb_publishable_demo_only',
        apiUrl: 'http://127.0.0.1:8000',
      }),
      () => null,
      () => {},
      async () => ({
        ok: status >= 200 && status < 300,
        status,
        async json() {
          return payload;
        },
      }),
    );

  // Invalid OTP
  await assert.rejects(
    () => mkClient(403, { error_code: 'otp_invalid', msg: 'Invalid token' }).verifyEmailOtp('admin@citycare.org', '000000'),
    (err) => err.code === 'otp_invalid' && /invalid 6-digit otp/i.test(err.message),
  );

  // Expired OTP
  await assert.rejects(
    () =>
      mkClient(403, { error_code: 'otp_expired', msg: 'Token has expired or is invalid' }).verifyEmailOtp(
        'admin@citycare.org',
        '111111',
      ),
    (err) => err.code === 'otp_expired' && /expired/i.test(err.message),
  );

  // Already-used / already-confirmed OTP
  await assert.rejects(
    () =>
      mkClient(400, { msg: 'User already confirmed' }).verifyEmailOtp('admin@citycare.org', '222222'),
    (err) => err.code === 'otp_already_used' && /already/i.test(err.message),
  );

  // Resend cooldown / rate limit
  await assert.rejects(
    () =>
      mkClient(429, { error_code: 'over_email_send_rate_limit', msg: 'For security purposes, you can only request this after 48 seconds.' }).resendConfirmationEmail(
        'admin@citycare.org',
      ),
    (err) => err.code === 'rate_limited' && /48 seconds/i.test(err.message),
  );

  // Resend success
  const okResend = await mkClient(200, {}).resendConfirmationEmail('admin@citycare.org');
  assert.deepEqual(okResend, {});
});

test('classifyRegistrationStatus renders pending, approved, and rejected states accurately', () => {
  const pending = classifyRegistrationStatus({
    application_status: 'pending',
    hospital_verification_status: 'pending',
    verification_outcome: 'needs_review',
    can_access_dashboard: false,
  });
  assert.equal(pending.status, 'pending');
  assert.match(pending.message, /awaiting Admin approval/i);
  assert.equal(pending.canEnterDashboard, false);

  const approvedActive = classifyRegistrationStatus({
    application_status: 'approved',
    hospital_verification_status: 'verified',
    verification_outcome: 'verified',
    can_access_dashboard: true,
  });
  assert.equal(approvedActive.status, 'approved');
  assert.equal(approvedActive.canEnterDashboard, true);

  const rejected = classifyRegistrationStatus({
    application_status: 'rejected',
    hospital_verification_status: 'failed',
    verification_outcome: 'failed',
    reviewer_note: 'Expired KPME certificate',
    can_access_dashboard: false,
  });
  assert.equal(rejected.status, 'rejected');
  assert.match(rejected.message, /Expired KPME certificate/);
  assert.equal(rejected.canEnterDashboard, false);
});

test('adjustBedDraftField reconciles total, available, occupied safely and normalizeDashboardData preserves specialists', () => {
  const base = { general_total: 0, general_available: 0, general_occupied: 0, temporarily_unavailable_beds: 0 };
  const added = adjustBedDraftField(base, 'general_total', 5);
  assert.equal(added.general_total, 5);
  assert.equal(added.general_available, 5);
  assert.equal(added.general_occupied, 0);

  const occUpdated = adjustBedDraftField(added, 'general_occupied', 2);
  assert.equal(occUpdated.general_occupied, 2);
  assert.equal(occUpdated.general_available, 3);

  const normalized = normalizeDashboardData({
    hospital: { id: 'h1', verification_status: 'verified' },
    staff: { user_id: 'u1', hospital_id: 'h1', staff_role: 'hospital_admin', is_active: true },
    specialists: [{ id: 'sp-1', doctor_name: 'Dr. Rao', specialization: 'Cardiologist', is_present: 1 }],
  });
  assert.equal(normalized.specialists.length, 1);
  assert.equal(normalized.specialists[0].is_present, true);
});

test('evaluateHospitalReadinessPrerequisites reports exact missing requirements until all readiness gates pass', () => {
  const unconfirmed = evaluateHospitalReadinessPrerequisites(
    { verification_status: 'verified' },
    { updated_at: null, acceptance_status: 'unconfirmed', ed_available: false, doctors_available: 0, temporary_overload: false },
    { general_available: 0, emergency_available: 0, icu_available: 0 },
    [],
  );
  assert.equal(unconfirmed.readyToEnable, false);
  assert.equal(unconfirmed.missing.length, 4);
  assert.ok(unconfirmed.missing.some((m) => /Save Readiness/i.test(m)));
  assert.ok(unconfirmed.missing.some((m) => /Accepting Emergencies/i.test(m)));
  assert.ok(unconfirmed.missing.some((m) => /ED.*Open/i.test(m)));
  assert.ok(unconfirmed.missing.some((m) => /Doctors On Duty/i.test(m)));
  assert.ok(unconfirmed.advisories.some((a) => /0 available beds/i.test(a)));

  const ready = evaluateHospitalReadinessPrerequisites(
    { verification_status: 'verified' },
    { updated_at: '2026-12-04T07:00:00Z', acceptance_status: 'accepting', ed_available: true, doctors_available: 2, temporary_overload: false, oxygen_ready: true, equipment_ready: true },
    { general_available: 3, emergency_available: 2, icu_available: 1 },
    [],
  );
  assert.equal(ready.readyToEnable, true);
  assert.deepEqual(ready.missing, []);
  assert.deepEqual(ready.advisories, []);
});

test('bed draft preserves current values (5 total, 4 avail, 1 occ) and increments cleanly past 6, 7, 8', () => {
  const cap = {
    general_total: 5,
    general_available: 4,
    general_occupied: 1,
    emergency_total: 4,
    emergency_available: 3,
    emergency_occupied: 1,
    icu_total: 3,
    icu_available: 3,
    icu_occupied: 0,
    isolation_total: 0,
    isolation_available: 0,
    isolation_occupied: 0,
    pediatric_total: 0,
    pediatric_available: 0,
    pediatric_occupied: 0,
    temporarily_unavailable_beds: 0,
  };
  let draft = buildBedDraftFromCapacity(cap);
  assert.equal(draft.general_total, 5);
  assert.equal(draft.general_available, 4);
  assert.equal(draft.general_occupied, 1);

  // Clicking + on total from 5 -> 6 -> 7 -> 8 keeps occupied=1 and scales available
  for (let expected = 6; expected <= 8; expected += 1) {
    draft = adjustBedDraftField(draft, 'general_total', draft.general_total + 1);
    assert.equal(draft.general_total, expected);
    assert.equal(draft.general_available, expected - 1);
    assert.equal(draft.general_occupied, 1);
  }

  // Starting from persisted 5, 4, 1 and clicking + on available preserves occupied=1 and grows total
  let availDraft = buildBedDraftFromCapacity(cap);
  availDraft = adjustBedDraftField(availDraft, 'general_available', availDraft.general_available + 1);
  assert.equal(availDraft.general_available, 5);
  assert.equal(availDraft.general_occupied, 1);
  assert.equal(availDraft.general_total, 6);
  availDraft = adjustBedDraftField(availDraft, 'general_available', availDraft.general_available + 1);
  assert.equal(availDraft.general_available, 6);
  assert.equal(availDraft.general_occupied, 1);
  assert.equal(availDraft.general_total, 7);

  // Starting from 0,0,0 (pediatric), clicking + on available or occupied never sticks at 0
  let pedDraft = buildBedDraftFromCapacity(cap);
  pedDraft = adjustBedDraftField(pedDraft, 'pediatric_available', 1);
  assert.equal(pedDraft.pediatric_available, 1);
  assert.equal(pedDraft.pediatric_total, 1);
  pedDraft = adjustBedDraftField(pedDraft, 'isolation_occupied', 1);
  assert.equal(pedDraft.isolation_occupied, 1);
  assert.equal(pedDraft.isolation_total, 1);

  const stats = computeCapacityStatsFromCapacity(cap);
  assert.equal(stats.total_beds, 12);
  assert.equal(stats.available_beds, 10);
  assert.equal(stats.occupied_beds, 2);
});

test('patient intake helpers distinguish verified medical info, track stale pings, sanitize tel hrefs, and prefill preparation drafts', () => {
  const unverified = summarizeMedicalFieldState({ available: false }, 'O+');
  assert.equal(unverified.hasValue, false);
  assert.equal(unverified.valueText, 'Not provided');

  const verified = summarizeMedicalFieldState({ available: true, verified_by_citizen: true }, 'Penicillin');
  assert.equal(verified.hasValue, true);
  assert.equal(verified.tone, 'emerald');
  assert.equal(verified.valueText, 'Penicillin');

  assert.equal(sanitizeTelHref('+91 98765 43210'), 'tel:+919876543210');
  assert.equal(sanitizeTelHref('invalid-phone'), null);

  const fresh = isTrackingStale({ recorded_at: '2026-12-08T10:00:00Z' }, Date.parse('2026-12-08T10:00:45Z'));
  assert.equal(fresh.stale, false);
  const old = isTrackingStale({ recorded_at: '2026-12-08T09:50:00Z' }, Date.parse('2026-12-08T10:00:00Z'));
  assert.equal(old.stale, true);

  const { draft, missingFields } = buildPreparationDraft({
    reference: 'LS-1001',
    incident_notes: 'Cardiac chest pain',
    patient: {
      full_name: 'Sneha Reddy',
      mobile: '+919876543210',
      age: 28,
      date_of_birth: null,
      gender: null,
      address: '#123 Koramangala, Bengaluru',
    },
    medical: {
      available: true,
      verified_by_citizen: true,
      blood_group: 'O+',
      allergies: 'Penicillin',
      chronic_conditions: 'Diabetes',
      current_medications: 'Metformin 500mg',
    },
    emergency_contacts: [{ id: 'ec-1', name: 'Ramesh Reddy', phone: '+919876543211', priority_order: 1 }],
  });
  assert.equal(draft.patient_full_name, 'Sneha Reddy');
  assert.equal(draft.blood_group, 'O+');
  assert.equal(draft.hospital_case_ref, 'LS-1001');
  assert.deepEqual(missingFields, ['Gender']);

  const thirdPartyDraft = buildPreparationDraft({
    reference: 'LS-1002',
    for_self: false,
    patient: { full_name: 'Patient name not provided', mobile: '+919800001111' },
    medical: { available: false, verification_state: 'third_party_request' },
    emergency_contacts: [],
  });
  assert.equal(thirdPartyDraft.draft.patient_full_name, '');
  assert.ok(thirdPartyDraft.missingFields.includes('Full Name'));
});

test('HospitalApiClient fetches emergency intake and saves patient preparation cleanly', async () => {
  const requests = [];
  const client = new HospitalApiClient(
    () => ({ apiUrl: 'http://127.0.0.1:8001', supabaseUrl: 'https://demo.supabase.co', supabaseAnonKey: 'anon' }),
    () => ({ accessToken: 'tok_hospital', refreshToken: null, expiresAt: Date.now() + 3600_000 }),
    () => {},
    async (url, init) => {
      requests.push({ url, init });
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ emergency_id: 'em-1', patient: { full_name: 'Sneha Reddy' } });
        },
      };
    },
  );

  const intake = await client.getEmergencyIntake('em-1');
  assert.equal(intake.patient.full_name, 'Sneha Reddy');
  await client.savePatientPreparation('em-1', { preparation_status: 'ready_for_arrival', patient_full_name: 'Sneha Reddy' });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'http://127.0.0.1:8001/api/v1/hospital/emergencies/em-1/intake');
  assert.equal(requests[1].url, 'http://127.0.0.1:8001/api/v1/hospital/emergencies/em-1/preparation');
  assert.equal(requests[1].init.method, 'PUT');
});






