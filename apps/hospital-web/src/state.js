export const BED_CATEGORIES = [
  { key: 'general', label: 'General Beds', accent: '#102A43' },
  { key: 'emergency', label: 'Emergency Beds', accent: '#B91C1C' },
  { key: 'icu', label: 'ICU Beds', accent: '#7C3AED' },
  { key: 'pediatric', label: 'Pediatric Beds', accent: '#0284C7' },
  { key: 'isolation', label: 'Isolation Beds', accent: '#B7791F' },
];

export const EQUIPMENT_CATEGORIES = [
  { value: 'ventilator', label: 'Ventilators' },
  { value: 'oxygen', label: 'Oxygen Cylinders / Supply' },
  { value: 'cardiac_monitor', label: 'Cardiac Monitors' },
  { value: 'defibrillator', label: 'Defibrillators' },
  { value: 'stretcher', label: 'Emergency Stretchers' },
  { value: 'wheelchair', label: 'Wheelchairs' },
  { value: 'emergency_kit', label: 'Emergency Kits' },
  { value: 'other', label: 'Other Medical Gear' },
];

export const MAINTENANCE_ACTIONS = [
  { value: 'inspection', label: 'Routine Inspection' },
  { value: 'calibration', label: 'Calibration Check' },
  { value: 'repair', label: 'Repair Completed' },
  { value: 'restocked', label: 'Restocked / Refilled' },
  { value: 'marked_out_of_service', label: 'Mark Out of Service' },
];

export const EMERGENCY_TYPE_LABELS = {
  heart_breathing: 'Cardiac / Breathing',
  accident_injury: 'Trauma / Accident',
  pregnancy: 'Maternity / Pregnancy',
  burns_fire: 'Burns / Fire',
  other_medical: 'General Medical',
};

export function getHospitalRoleCapabilities(staffRole, canManageAvailability = false) {
  const role = staffRole || 'emergency_coordinator';
  return {
    role,
    canRespondRequests: role === 'hospital_admin' || role === 'emergency_coordinator',
    canAdvanceAdmission: role === 'hospital_admin' || role === 'emergency_coordinator',
    canManageBeds: role === 'hospital_admin' || role === 'bed_manager' || role === 'emergency_coordinator',
    canManageEquipment: role === 'hospital_admin' || role === 'equipment_manager' || role === 'emergency_coordinator',
    canManageReadiness: role === 'hospital_admin' || role === 'emergency_coordinator',
    canToggleAccepting:
      role === 'hospital_admin' || (role === 'emergency_coordinator' && Boolean(canManageAvailability)),
  };
}

export function validateBedPayload(raw) {
  const errors = [];
  const out = {
    temporarily_unavailable_beds: Number(raw.temporarily_unavailable_beds ?? 0),
  };
  if (!Number.isInteger(out.temporarily_unavailable_beds) || out.temporarily_unavailable_beds < 0) {
    errors.push('Temporarily unavailable beds must be a non-negative integer.');
  }
  for (const cat of BED_CATEGORIES) {
    const total = Number(raw[`${cat.key}_total`] ?? 0);
    const available = Number(raw[`${cat.key}_available`] ?? 0);
    const occupied = Number(raw[`${cat.key}_occupied`] ?? 0);
    if (!Number.isInteger(total) || !Number.isInteger(available) || !Number.isInteger(occupied)) {
      errors.push(`${cat.label}: counts must be whole integers.`);
      continue;
    }
    if (total < 0 || available < 0 || occupied < 0) {
      errors.push(`${cat.label}: negative bed counts are not permitted.`);
      continue;
    }
    if (available + occupied > total) {
      errors.push(`${cat.label}: available (${available}) + occupied (${occupied}) exceeds total (${total}).`);
      continue;
    }
    out[`${cat.key}_total`] = total;
    out[`${cat.key}_available`] = available;
    out[`${cat.key}_occupied`] = occupied;
  }
  return { valid: errors.length === 0, errors, payload: out };
}

export function validateEquipmentPayload(raw) {
  const errors = [];
  const name = String(raw.name || '').trim();
  const total = Number(raw.total_qty ?? 0);
  const avail = Number(raw.available_qty ?? 0);
  const inUse = Number(raw.in_use_qty ?? 0);
  const oos = Number(raw.out_of_service_qty ?? 0);

  if (name.length < 2 || name.length > 100) {
    errors.push('Equipment name must be between 2 and 100 characters.');
  }
  for (const [label, n] of [
    ['Total', total],
    ['Available', avail],
    ['In Use', inUse],
    ['Out of Service', oos],
  ]) {
    if (!Number.isInteger(n) || n < 0) {
      errors.push(`${label} quantity must be a non-negative integer.`);
    }
  }
  if (avail + inUse + oos > total) {
    errors.push(`Available (${avail}) + In Use (${inUse}) + Out of Service (${oos}) exceeds Total (${total}).`);
  }
  return {
    valid: errors.length === 0,
    errors,
    payload: {
      ...(raw.id ? { id: String(raw.id) } : {}),
      name,
      category: raw.category || 'other',
      total_qty: total,
      available_qty: avail,
      in_use_qty: inUse,
      out_of_service_qty: oos,
      status: raw.status || 'available',
    },
  };
}

export function getNextAdmissionActions(trip) {
  if (!trip || trip.request_status === 'completed' || trip.request_status === 'cancelled' || trip.cancelled_at) {
    return [];
  }
  const adm = trip.admission_status || 'incoming';
  const drv = trip.driver_status || '';
  if (adm === 'completed') return [];
  if (adm === 'admitted') {
    return [{ action: 'complete', label: 'Complete Handoff', style: 'primary' }];
  }
  if (adm === 'ambulance_arrived' || drv === 'ARRIVED_AT_HOSPITAL') {
    return [
      { action: 'admit', label: 'Admit Patient', style: 'outline' },
      { action: 'admit_and_complete', label: 'Confirm Arrival & Complete Handoff', style: 'primary' },
    ];
  }
  if (adm === 'incoming') {
    return [{ action: 'acknowledge', label: 'Acknowledge Incoming Ambulance', style: 'primary' }];
  }
  if (adm === 'acknowledged') {
    return [{ action: 'mark_arrived', label: 'Mark Ambulance Arrived', style: 'outline' }];
  }
  return [];
}

export function buildBedTilesForCategory(cap, categoryKey, maxTiles = 36) {
  const total = Math.max(0, Number(cap?.[`${categoryKey}_total`] ?? 0));
  const avail = Math.max(0, Number(cap?.[`${categoryKey}_available`] ?? 0));
  const occ = Math.max(0, Number(cap?.[`${categoryKey}_occupied`] ?? 0));
  const maint = Math.max(0, total - avail - occ);

  const count = Math.min(total, maxTiles);
  const scale = total > maxTiles && total > 0 ? maxTiles / total : 1;
  const nAvail = Math.min(count, Math.round(avail * scale));
  const nOcc = Math.min(count - nAvail, Math.round(occ * scale));

  const prefix = categoryKey.slice(0, 3).toUpperCase();
  const tiles = [];
  for (let i = 0; i < count; i += 1) {
    let state = 'unavailable';
    if (i < nAvail) state = 'available';
    else if (i < nAvail + nOcc) state = 'occupied';
    tiles.push({
      code: `${prefix}-${String(i + 1).padStart(2, '0')}`,
      state,
    });
  }
  return {
    tiles,
    truncated: total > maxTiles,
    total,
    available: avail,
    occupied: occ,
    unavailable: maint,
  };
}

export function inferRequiredResources(req) {
  const chips = [];
  if (req?.priority === 'critical' || req?.emergency_type === 'heart_breathing') {
    chips.push('ICU / ER Bed', 'Oxygen Supply', 'Cardiac Monitor');
  } else if (req?.emergency_type === 'accident_injury' || req?.emergency_type === 'burns_fire') {
    chips.push('Emergency Trauma Bay', 'Oxygen Supply');
  } else if (req?.emergency_type === 'pregnancy') {
    chips.push('Maternity / ER Bed');
  } else {
    chips.push('Emergency Bed');
  }
  const notesLower = String(req?.notes || '').toLowerCase();
  if (notesLower.includes('pediatric') || (typeof req?.patient_age === 'number' && req.patient_age < 15)) {
    chips.push('Pediatric Care');
  }
  return chips;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((v) => typeof v !== 'number' || Number.isNaN(v))) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function formatLocationBadge(loc) {
  if (!loc || loc.latitude == null || loc.longitude == null) {
    return { label: 'Awaiting GPS Fix', tone: 'muted', isSimulated: false };
  }
  if (loc.source === 'demo') {
    return { label: 'Demo Simulated GPS', tone: 'warning', isSimulated: true };
  }
  return { label: 'Live Device GPS', tone: 'success', isSimulated: false };
}

export const HOSPITAL_TYPES = [
  { value: 'multi_specialty', label: 'Multi-Specialty Hospital' },
  { value: 'trauma_center', label: 'Trauma & Emergency Center' },
  { value: 'cardiac_specialty', label: 'Cardiac Specialty Institute' },
  { value: 'general_hospital', label: 'General Hospital' },
  { value: 'clinic_er', label: '24x7 Emergency Clinic' },
  { value: 'maternity_pediatric', label: 'Maternity & Pediatric Hospital' },
  { value: 'other', label: 'Other Licensed Facility' },
];

export function validateRegistrationStep1(draft) {
  const errors = [];
  const name = String(draft.hospital_name || '').trim();
  const addr = String(draft.address || '').trim();
  const city = String(draft.city || '').trim();
  const st = String(draft.state || '').trim();
  const pin = String(draft.pin_code || '').trim();
  const phone = String(draft.official_phone || '').trim();
  const email = String(draft.official_email || '').trim();
  const website = String(draft.website || '').trim();
  const latRaw = String(draft.latitude ?? '').trim();
  const lonRaw = String(draft.longitude ?? '').trim();

  if (name.length < 2) errors.push('Official hospital name is required.');
  if (addr.length < 5) errors.push('Full hospital street address must be at least 5 characters.');
  if (city.length < 2 || st.length < 2) errors.push('City and state are required.');
  if (!/^[A-Za-z0-9 -]{4,12}$/.test(pin)) errors.push('Valid PIN / postal code (4-12 characters) is required.');
  if (!/^\+[0-9]{8,15}$/.test(phone)) errors.push('Official contact number must use international format, e.g. +918022210108.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push('Valid official hospital email is required.');
  if (website && !/^https?:\/\//i.test(website)) errors.push('Website URL must start with http:// or https://.');
  if ((latRaw !== '') !== (lonRaw !== '')) {
    errors.push('Enter both latitude and longitude, or leave both blank.');
  } else if (latRaw !== '') {
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (Number.isNaN(lat) || lat < -90 || lat > 90 || Number.isNaN(lon) || lon < -180 || lon > 180) {
      errors.push('Latitude (-90..90) and longitude (-180..180) must be valid coordinates.');
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateRegistrationStep2(draft) {
  const errors = [];
  const regNo = String(draft.registration_number || '').trim();
  const auth = String(draft.issuing_authority || '').trim();
  const certRef = String(draft.certificate_doc_ref || '').trim();
  if (regNo.length < 4) errors.push('Hospital registration / license number (at least 4 characters) is required.');
  if (auth.length < 2) errors.push('Issuing authority is required.');
  if (certRef.length < 3) errors.push('Supporting registration certificate document reference is required.');
  return { valid: errors.length === 0, errors };
}

export function validateRegistrationStep3(draft) {
  const errors = [];
  const name = String(draft.admin_full_name || '').trim();
  const email = String(draft.admin_email || '').trim();
  const mobile = String(draft.admin_mobile || '').trim();
  const pwd = String(draft.password || '');
  const confirm = String(draft.confirm_password || '');
  if (name.length < 2) errors.push('Administrator full name is required.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push('Valid administrator work email is required.');
  if (!/^\+[0-9]{8,15}$/.test(mobile)) errors.push('Administrator mobile must use format +919876543210.');
  if (pwd.length < 8) errors.push('Password must be at least 8 characters.');
  if (pwd !== confirm) errors.push('Password and Confirm Password do not match.');
  return { valid: errors.length === 0, errors };
}

export function buildRegistrationPayload(draft) {
  const latRaw = String(draft.latitude ?? '').trim();
  const lonRaw = String(draft.longitude ?? '').trim();
  return {
    hospital_name: String(draft.hospital_name || '').trim(),
    hospital_type: draft.hospital_type || 'multi_specialty',
    address: String(draft.address || '').trim(),
    city: String(draft.city || '').trim(),
    state: String(draft.state || '').trim(),
    pin_code: String(draft.pin_code || '').trim(),
    latitude: latRaw !== '' ? Number(latRaw) : null,
    longitude: lonRaw !== '' ? Number(lonRaw) : null,
    official_phone: String(draft.official_phone || '').trim(),
    official_email: String(draft.official_email || '').trim().toLowerCase(),
    website: String(draft.website || '').trim() || null,
    registration_number: String(draft.registration_number || '').trim().toUpperCase(),
    issuing_authority: String(draft.issuing_authority || '').trim(),
    registration_valid_until: String(draft.registration_valid_until || '').trim() || null,
    certificate_doc_ref: String(draft.certificate_doc_ref || '').trim(),
    authority_letter_doc_ref: String(draft.authority_letter_doc_ref || '').trim() || null,
    admin_full_name: String(draft.admin_full_name || '').trim(),
    admin_email: String(draft.admin_email || '').trim().toLowerCase(),
    admin_mobile: String(draft.admin_mobile || '').trim(),
    password: String(draft.password || ''),
    confirm_password: String(draft.confirm_password || ''),
    confirmed_accurate: Boolean(draft.confirmed_accurate),
  };
}

const VALID_STAFF_ROLES = new Set([
  'hospital_admin',
  'emergency_coordinator',
  'bed_manager',
  'equipment_manager',
]);

export function canEnterHospitalDashboard(data) {
  if (!data || typeof data !== 'object') return false;
  const h = data.hospital;
  const s = data.staff;
  if (!h || !h.id || h.verification_status !== 'verified') return false;
  if (!s || !s.hospital_id || s.hospital_id !== h.id) return false;
  if (s.is_active === false) return false;
  if (!VALID_STAFF_ROLES.has(s.staff_role)) return false;
  return true;
}

function parseDepartments(raw) {
  if (Array.isArray(raw)) return raw.filter((v) => typeof v === 'string' && v.trim());
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '{}') return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string' && v.trim()) : [];
      } catch {
        return [];
      }
    }
    return trimmed
      .replace(/^\{|\}$/g, '')
      .split(',')
      .map((s) => s.replace(/^"|"$/g, '').trim())
      .filter(Boolean);
  }
  return [];
}

export function normalizeDashboardData(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw.hospital && typeof raw.hospital === 'object' ? { ...raw.hospital } : {};
  h.departments = parseDepartments(h.departments);
  h.is_accepting_emergencies = Boolean(h.is_accepting_emergencies);
  h.is_demo = Boolean(h.is_demo);

  const s = raw.staff && typeof raw.staff === 'object' ? { ...raw.staff } : {};
  const cap = raw.capacity && typeof raw.capacity === 'object' ? { ...raw.capacity } : {};
  for (const cat of BED_CATEGORIES) {
    cap[`${cat.key}_total`] = Number(cap[`${cat.key}_total`] ?? 0);
    cap[`${cat.key}_available`] = Number(cap[`${cat.key}_available`] ?? 0);
    cap[`${cat.key}_occupied`] = Number(cap[`${cat.key}_occupied`] ?? 0);
  }
  cap.temporarily_unavailable_beds = Number(cap.temporarily_unavailable_beds ?? 0);

  const rd = raw.readiness && typeof raw.readiness === 'object' ? { ...raw.readiness } : {};
  rd.acceptance_status = rd.acceptance_status || 'unconfirmed';
  rd.doctors_available = Number(rd.doctors_available ?? 0);
  rd.nurses_available = Number(rd.nurses_available ?? 0);

  const eq = (Array.isArray(raw.equipment) ? raw.equipment : []).map((item) => ({
    ...item,
    name: item?.name || 'Medical Equipment',
    category: item?.category || 'other',
    status: item?.status || 'available',
    verification_status: item?.verification_status || 'pending',
    total_qty: Number(item?.total_qty ?? 0),
    available_qty: Number(item?.available_qty ?? 0),
    in_use_qty: Number(item?.in_use_qty ?? 0),
    out_of_service_qty: Number(item?.out_of_service_qty ?? 0),
  }));

  const specialists = (Array.isArray(raw.specialists) ? raw.specialists : []).map((sp) => ({
    ...sp,
    doctor_name: sp?.doctor_name || 'Specialist Doctor',
    specialization: sp?.specialization || 'Emergency Medicine',
    is_present: Boolean(sp?.is_present),
    availability_date: sp?.availability_date || null,
    attendance_source: sp?.attendance_source || 'manual',
    updated_at: sp?.updated_at || null,
  }));

  const reqs = (Array.isArray(raw.requests) ? raw.requests : []).map((r) => ({
    ...r,
    response_status: r?.response_status || 'notified',
    priority: r?.priority || 'medium',
    emergency_type: r?.emergency_type || 'other_medical',
    pickup_address: r?.pickup_address || 'Area Redacted (Hospital View)',
  }));

  const trips = (Array.isArray(raw.incoming_trips) ? raw.incoming_trips : []).map((t) => ({
    ...t,
    admission_status: t?.admission_status || 'incoming',
    priority: t?.priority || 'medium',
    emergency_type: t?.emergency_type || 'other_medical',
  }));

  return {
    ...raw,
    hospital: h,
    staff: s,
    capacity: cap,
    readiness: rd,
    equipment: eq,
    specialists,
    maintenance_records: Array.isArray(raw.maintenance_records) ? raw.maintenance_records : [],
    requests: reqs,
    incoming_trips: trips,
    notifications: Array.isArray(raw.notifications) ? raw.notifications : [],
    redirect_hospitals: Array.isArray(raw.redirect_hospitals) ? raw.redirect_hospitals : [],
    stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : {},
  };
}

export function buildBedDraftFromCapacity(cap) {
  const c = cap && typeof cap === 'object' ? cap : {};
  const draft = {
    temporarily_unavailable_beds: Math.max(0, Math.floor(Number(c.temporarily_unavailable_beds ?? 0) || 0)),
  };
  for (const cat of BED_CATEGORIES) {
    draft[`${cat.key}_total`] = Math.max(0, Math.floor(Number(c[`${cat.key}_total`] ?? 0) || 0));
    draft[`${cat.key}_available`] = Math.max(0, Math.floor(Number(c[`${cat.key}_available`] ?? 0) || 0));
    draft[`${cat.key}_occupied`] = Math.max(0, Math.floor(Number(c[`${cat.key}_occupied`] ?? 0) || 0));
  }
  return draft;
}

export function computeCapacityStatsFromCapacity(cap, existingStats = {}) {
  const c = cap && typeof cap === 'object' ? cap : {};
  const totalBeds = BED_CATEGORIES.reduce((acc, cat) => acc + Math.max(0, Number(c[`${cat.key}_total`] ?? 0)), 0);
  const availBeds = BED_CATEGORIES.reduce((acc, cat) => acc + Math.max(0, Number(c[`${cat.key}_available`] ?? 0)), 0);
  const occBeds = BED_CATEGORIES.reduce((acc, cat) => acc + Math.max(0, Number(c[`${cat.key}_occupied`] ?? 0)), 0);
  const icuTotal = Math.max(0, Number(c.icu_total ?? 0));
  const icuOcc = Math.max(0, Number(c.icu_occupied ?? 0));
  return {
    ...(existingStats && typeof existingStats === 'object' ? existingStats : {}),
    total_beds: totalBeds,
    available_beds: availBeds,
    occupied_beds: occBeds,
    unavailable_beds: Math.max(0, Number(c.temporarily_unavailable_beds ?? 0)),
    icu_utilization_pct: icuTotal > 0 ? Math.round((icuOcc / icuTotal) * 100) : 0,
  };
}

export function adjustBedDraftField(draft, fieldKey, rawValue) {
  const next = { ...draft };
  const val = Math.max(0, Math.floor(Number(rawValue) || 0));
  if (fieldKey === 'temporarily_unavailable_beds') {
    next.temporarily_unavailable_beds = val;
    return next;
  }
  const idx = fieldKey.lastIndexOf('_');
  if (idx <= 0) {
    next[fieldKey] = val;
    return next;
  }
  const cat = fieldKey.slice(0, idx);
  const kind = fieldKey.slice(idx + 1);
  const totKey = `${cat}_total`;
  const availKey = `${cat}_available`;
  const occKey = `${cat}_occupied`;
  const oldTotal = Math.max(0, Number(next[totKey] ?? 0));
  const oldAvail = Math.max(0, Number(next[availKey] ?? 0));
  const oldOcc = Math.max(0, Number(next[occKey] ?? 0));

  if (kind === 'total') {
    const delta = val - oldTotal;
    next[totKey] = val;
    const newOcc = Math.min(oldOcc, val);
    const newAvail = Math.max(0, Math.min(val - newOcc, oldAvail + delta));
    next[availKey] = newAvail;
    next[occKey] = newOcc;
  } else if (kind === 'occupied') {
    if (val > oldTotal) {
      next[totKey] = val;
      next[occKey] = val;
      next[availKey] = 0;
    } else {
      next[occKey] = val;
      next[availKey] = Math.max(0, oldTotal - val);
    }
  } else if (kind === 'available') {
    next[availKey] = val;
    if (val + oldOcc > oldTotal) {
      // Preserve currently occupied beds by expanding total capacity when adding available beds
      next[totKey] = val + oldOcc;
    }
  } else {
    next[fieldKey] = val;
  }
  return next;
}

export function maskEmailAddress(email) {
  const clean = String(email || '').trim();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0 || atIndex === clean.length - 1) {
    return 'your registered email';
  }
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (local.length === 1) return `*@${domain}`;
  if (local.length === 2) return `${local[0]}*@${domain}`;
  const visible = local.slice(0, 2);
  const maskedCount = Math.min(5, Math.max(2, local.length - 2));
  return `${visible}${'*'.repeat(maskedCount)}@${domain}`;
}

export function validateOtpCode(code) {
  const normalized = String(code ?? '').replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Enter the 6-digit verification code sent to your email.',
    };
  }
  return { valid: true, normalized, error: null };
}

export function getResendCooldownRemainingSeconds(cooldownUntilMs, nowMs = Date.now()) {
  const target = Number(cooldownUntilMs || 0);
  if (!Number.isFinite(target) || target <= nowMs) return 0;
  return Math.ceil((target - nowMs) / 1000);
}

export function mapOtpAuthError(status, data, action = 'verify') {
  const code = String(data?.error_code || data?.code || '').toLowerCase();
  const rawMsg = String(data?.msg || data?.error_description || data?.message || data?.error || '').trim();
  const lower = rawMsg.toLowerCase();

  if (
    lower.includes('already confirmed') ||
    lower.includes('already verified') ||
    lower.includes('already been used') ||
    lower.includes('already used') ||
    code === 'email_exists'
  ) {
    return {
      code: 'otp_already_used',
      message: 'This OTP has already been used or your email is already verified. Continue to Application Status or Sign In.',
    };
  }

  if (
    status === 429 ||
    code.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('for security purposes')
  ) {
    return {
      code: 'rate_limited',
      message: rawMsg || 'Too many OTP requests. Please wait for the cooldown timer before trying again.',
    };
  }

  if (code === 'otp_expired' || lower.includes('expired')) {
    return {
      code: 'otp_expired',
      message: 'Verification code is invalid or has expired. Please double-check the latest email or click Resend OTP.',
    };
  }

  if (
    lower.includes('invalid') ||
    lower.includes('token') ||
    lower.includes('otp') ||
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 422
  ) {
    return {
      code: 'otp_invalid',
      message: 'Invalid 6-digit OTP code. Please verify the code in your email and try again.',
    };
  }

  return {
    code: 'otp_error',
    message: rawMsg || (action === 'resend' ? 'Unable to resend OTP email.' : 'Unable to verify OTP code.'),
  };
}

export function classifyRegistrationStatus(record) {
  const rec = record && typeof record === 'object' ? record : {};
  const appStatus = String(rec.application_status || 'pending').toLowerCase();
  const hospVer = String(rec.hospital_verification_status || 'pending').toLowerCase();
  const outcome = String(rec.verification_outcome || 'needs_review').toLowerCase();
  const canAccess = Boolean(rec.can_access_dashboard);

  if (appStatus === 'rejected' || hospVer === 'failed' || outcome === 'failed') {
    return {
      status: 'rejected',
      pillTone: 'crimson',
      pillLabel: 'Rejected',
      title: 'Application Not Approved',
      message: rec.reviewer_note
        ? `Rejected by Admin review: ${rec.reviewer_note}`
        : 'Hospital portal access was denied because this application was rejected by Admin review.',
      canEnterDashboard: false,
    };
  }

  if ((appStatus === 'approved' && hospVer === 'verified') || canAccess) {
    return {
      status: 'approved',
      pillTone: 'emerald',
      pillLabel: 'Approved',
      title: 'Hospital Application Approved',
      message: canAccess
        ? 'Your hospital is verified and your administrator access is active. Continue to the Hospital Dashboard to configure beds and readiness.'
        : 'Your hospital is verified by Admin. Sign in or refresh your session to enter the Hospital Dashboard.',
      canEnterDashboard: canAccess,
    };
  }

  return {
    status: 'pending',
    pillTone: 'amber',
    pillLabel: 'Pending Review',
    title: 'Application Submitted',
    message: 'Your hospital application is awaiting Admin approval.',
    canEnterDashboard: false,
  };
}

export function evaluateHospitalReadinessPrerequisites(hospital, readiness, capacity, equipment) {
  const h = hospital && typeof hospital === 'object' ? hospital : {};
  const r = readiness && typeof readiness === 'object' ? readiness : {};
  const cap = capacity && typeof capacity === 'object' ? capacity : {};
  const eqList = Array.isArray(equipment) ? equipment : [];

  const verifiedOk = String(h.verification_status || '').toLowerCase() === 'verified';
  const readinessSaved = Boolean(r.updated_at);
  const acceptanceStatus = String(r.acceptance_status || 'unconfirmed').toLowerCase();
  const acceptanceOk = acceptanceStatus === 'accepting' || acceptanceStatus === 'limited';
  const edOpen = Boolean(r.ed_available);
  const notOverloaded = !Boolean(r.temporary_overload);
  const doctorsCount = Number(r.doctors_available || 0);
  const doctorsOk = doctorsCount >= 1;

  const checks = [
    {
      key: 'verified',
      label: 'Admin Verification Approved',
      ok: verifiedOk,
      detail: verifiedOk ? 'Verified hospital account' : `Verification status is ${h.verification_status || 'pending'}`,
    },
    {
      key: 'readiness_saved',
      label: 'Readiness Confirmed & Saved',
      ok: readinessSaved,
      detail: readinessSaved ? 'Clinical readiness saved' : 'Click Save Readiness in the Readiness tab',
    },
    {
      key: 'acceptance_mode',
      label: 'Acceptance Mode Active',
      ok: acceptanceOk,
      detail: acceptanceOk ? `Mode: ${acceptanceStatus}` : 'Select Accepting Emergencies or Limited Capacity',
    },
    {
      key: 'ed_open',
      label: 'Emergency Department (ED) Open',
      ok: edOpen,
      detail: edOpen ? 'ED toggle is ON' : 'Turn ON Emergency Department (ED) Open',
    },
    {
      key: 'doctors_on_duty',
      label: 'Doctors On Duty >= 1',
      ok: doctorsOk,
      detail: doctorsOk ? `${doctorsCount} doctor(s) on duty` : 'Set Doctors On Duty to at least 1',
    },
    {
      key: 'not_overloaded',
      label: 'Not in Temporary Overload',
      ok: notOverloaded,
      detail: notOverloaded ? 'Normal operating load' : 'Turn OFF Temporary Overload Mode',
    },
  ];

  const missing = checks.filter((c) => !c.ok).map((c) => c.detail);

  const totalAvailBeds =
    Number(cap.general_available || 0) +
    Number(cap.emergency_available || 0) +
    Number(cap.icu_available || 0) +
    Number(cap.isolation_available || 0) +
    Number(cap.pediatric_available || 0);
  const workingEqCount = eqList.reduce(
    (sum, item) => sum + (item?.status === 'available' ? Number(item?.available_qty || 0) : 0),
    0,
  );
  const advisories = [];
  if (totalAvailBeds <= 0) {
    advisories.push('0 available beds currently saved — update Beds if beds are free for incoming patients.');
  }
  if (!r.oxygen_ready) {
    advisories.push('Oxygen Supply Ready is OFF.');
  }
  if (!r.equipment_ready && workingEqCount <= 0) {
    advisories.push('Critical Equipment Ready is OFF and no available equipment units are recorded.');
  }

  return {
    verifiedOk,
    readinessSaved,
    acceptanceOk,
    edOpen,
    doctorsOk,
    notOverloaded,
    readyToEnable: verifiedOk && readinessSaved && acceptanceOk && edOpen && doctorsOk && notOverloaded,
    checks,
    missing,
    advisories,
  };
}

export function sanitizeTelHref(phone) {
  const raw = String(phone || '').trim();
  const compact = raw.replace(/[\s()-]/g, '');
  if (/^\+?[0-9]{8,15}$/.test(compact)) {
    return `tel:${compact}`;
  }
  return null;
}

export function isTrackingStale(lastKnownLoc, nowMs = Date.now(), staleAfterMs = 120_000) {
  if (!lastKnownLoc || !lastKnownLoc.recorded_at) {
    return { stale: true, reason: 'No live GPS ping received yet' };
  }
  const ts = Date.parse(lastKnownLoc.recorded_at);
  if (Number.isNaN(ts)) {
    return { stale: true, reason: 'Location timestamp unavailable' };
  }
  const ageSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (nowMs - ts > staleAfterMs) {
    const mins = Math.max(1, Math.round(ageSec / 60));
    return { stale: true, reason: `Last ping ${mins} min ago (stale)` };
  }
  return { stale: false, reason: `Updated ${ageSec}s ago` };
}

export function summarizeMedicalFieldState(medical, fieldValue) {
  const cleaned = fieldValue != null ? String(fieldValue).trim() : '';
  if (!medical || medical.available === false) {
    return {
      valueText: 'Not provided',
      statusText: medical?.verification_state === 'third_party_request' ? 'Not applicable (third-party)' : 'Not provided',
      tone: 'muted',
      hasValue: false,
    };
  }
  if (!cleaned) {
    return {
      valueText: 'Not provided',
      statusText: 'Missing',
      tone: 'muted',
      hasValue: false,
    };
  }
  return {
    valueText: cleaned,
    statusText: medical.verified_by_citizen ? 'Provided by citizen' : 'Self-reported (unverified timestamp)',
    tone: medical.verified_by_citizen ? 'emerald' : 'amber',
    hasValue: true,
  };
}

export function buildPreparationDraft(intake) {
  const p = intake?.patient || {};
  const m = intake?.medical || {};
  const prep = intake?.preparation || {};
  const medAvail = Boolean(m.available);

  const rawPatientName = String(p.full_name || '').trim();
  const safePatientName = rawPatientName === 'Patient name not provided' ? '' : rawPatientName;

  const draft = {
    preparation_status: prep.preparation_status || 'draft',
    patient_full_name: prep.patient_full_name ?? safePatientName,
    patient_mobile: prep.patient_mobile ?? p.mobile ?? '',
    patient_dob: prep.patient_dob ?? p.date_of_birth ?? '',
    patient_age: prep.patient_age ?? (p.age != null ? p.age : ''),
    patient_gender: prep.patient_gender ?? p.gender ?? '',
    patient_address: prep.patient_address ?? p.address ?? '',
    blood_group: prep.blood_group ?? (medAvail ? m.blood_group ?? '' : ''),
    allergies: prep.allergies ?? (medAvail ? m.allergies ?? '' : ''),
    chronic_conditions: prep.chronic_conditions ?? (medAvail ? m.chronic_conditions ?? '' : ''),
    current_medications: prep.current_medications ?? (medAvail ? m.current_medications ?? '' : ''),
    hospital_case_ref: prep.hospital_case_ref ?? intake?.reference ?? '',
    intake_notes: prep.intake_notes ?? intake?.incident_notes ?? '',
  };

  const missingFields = [];
  if (!String(draft.patient_full_name || '').trim()) missingFields.push('Full Name');
  if (!String(draft.patient_mobile || '').trim()) missingFields.push('Mobile Number');
  if (!String(draft.patient_dob || '').trim() && (draft.patient_age === '' || draft.patient_age == null)) {
    missingFields.push('Date of Birth / Age');
  }
  if (!String(draft.patient_gender || '').trim()) missingFields.push('Gender');
  if (!String(draft.patient_address || '').trim()) missingFields.push('Residential Address');
  if (!String(draft.blood_group || '').trim()) missingFields.push('Blood Group');
  if (!String(draft.allergies || '').trim()) missingFields.push('Allergies');
  if (!Array.isArray(intake?.emergency_contacts) || intake.emergency_contacts.length === 0) {
    missingFields.push('Emergency Contact');
  }

  return { draft, missingFields };
}





