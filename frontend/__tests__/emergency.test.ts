import {
  buildAddressFromParts, buildPayload, canCancel, coordinatesLabel, emptyDraft, formatRequestTime, isActive,
  normalizePhone, parseAge, splitRequests, statusInfo, typeLabel, validateAddress, type RequestDraft,
} from '../utils/emergency';

const good = (over: Partial<RequestDraft> = {}): RequestDraft => ({
  ...emptyDraft(),
  type: 'accident_injury',
  contactPhone: '98765 43210',
  location: { source: 'manual', address: '24 Oak Avenue, Riverside' },
  ...over,
});

describe('phone normalisation', () => {
  it('adds the default dial code and drops leading zeros', () => {
    expect(normalizePhone('98765 43210', '+91')).toBe('+919876543210');
    expect(normalizePhone('098765-43210', '+91')).toBe('+919876543210');
  });
  it('keeps an explicit country code', () => {
    expect(normalizePhone('+1 (202) 555-0148', '+91')).toBe('+12025550148');
  });
  it('returns empty for nothing usable', () => {
    expect(normalizePhone('', '+91')).toBe('');
    expect(normalizePhone('abc', '+91')).toBe('');
  });
});

describe('field rules', () => {
  it('validates the address', () => {
    expect(validateAddress('abc')).toBe('Enter the pickup address (at least 5 characters).');
    expect(validateAddress('  24 Oak  ')).toBe(undefined);
    expect(validateAddress('x'.repeat(301))).toBe('The address is too long (300 characters at most).');
  });
  it('parses age', () => {
    expect(parseAge('')).toEqual({ value: null });
    expect(parseAge(' 42 ')).toEqual({ value: 42 });
    expect(parseAge('0')).toEqual({ value: 0 });
    expect(parseAge('121').error).toBe('Enter an age from 0 to 120, or leave it empty.');
    expect(parseAge('-3').error).toBe('Enter an age from 0 to 120, or leave it empty.');
    expect(parseAge('4.5').error).toBe('Enter an age from 0 to 120, or leave it empty.');
  });
});

describe('buildPayload', () => {
  it('builds a payload for "myself" using the profile name', () => {
    const r = buildPayload(good(), 'Maya Patel', '+91');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.patient_name).toBe('Maya Patel');
      expect(r.payload.contact_phone).toBe('+919876543210');
      expect(r.payload.location_source).toBe('manual');
      expect(r.payload.latitude).toBe(null);
      expect(r.payload.notes).toBe(null);
      expect(r.payload.patient_age).toBe(null);
    }
  });
  it('uses the typed patient for someone else, with age and trimmed notes', () => {
    const r = buildPayload(good({ forSelf: false, patientName: ' Ravi K ', patientAge: '67', notes: ' Gate 2 ' }), 'Maya Patel', '+91');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.for_self).toBe(false);
      expect(r.payload.patient_name).toBe('Ravi K');
      expect(r.payload.patient_age).toBe(67);
      expect(r.payload.notes).toBe('Gate 2');
    }
  });
  it('preserves receiving_hospital_id when a hospital is selected', () => {
    const r = buildPayload(
      good({
        receivingHospitalId: 'hosp-300m',
        receivingHospitalName: 'Clinic 300m',
      }),
      'Maya Patel',
      '+91',
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.receiving_hospital_id).toBe('hosp-300m');
    }
  });
  it('keeps GPS coordinates only for gps locations', () => {
    const gps = buildPayload(good({ location: { source: 'gps', address: 'MG Road, Bengaluru', latitude: 12.97, longitude: 77.59 } }), 'Maya Patel', '+91');
    expect(gps.ok && gps.payload.latitude).toBe(12.97);
    expect(gps.ok && gps.payload.location_source).toBe('gps');
    const manual = buildPayload(good({ location: { source: 'manual', address: 'MG Road, Bengaluru', latitude: 12.97, longitude: 77.59 } }), 'Maya Patel', '+91');
    expect(manual.ok && manual.payload.latitude).toBe(null);
  });
  it('reports every missing field', () => {
    const r = buildPayload(emptyDraft(), '', '+91');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.type).toBe('Choose the closest emergency type.');
      expect(r.errors.location).toBe('Choose where the ambulance should come.');
      expect(r.errors.patientName).toBe('Add your name in Profile > Personal information first.');
      expect(r.errors.contactPhone).toBe('Enter a phone number the responders can call.');
    }
  });
  it('asks for the patient name when someone else', () => {
    const r = buildPayload(good({ forSelf: false }), 'Maya Patel', '+91');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.patientName).toBe('Enter the patient’s name.');
  });
  it('rejects a bad age, a bad phone and long notes', () => {
    const r = buildPayload(good({ patientAge: '200', contactPhone: '123', notes: 'n'.repeat(501) }), 'Maya Patel', '+91');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.patientAge).toBe('Enter an age from 0 to 120, or leave it empty.');
      expect(r.errors.contactPhone).toBe('Enter a phone number the responders can call.');
      expect(r.errors.notes).toBe('Notes can be 500 characters at most.');
    }
  });
});

describe('status rules', () => {
  it('never claims an ambulance for a new request', () => {
    const s = statusInfo('submitted');
    expect(s.label).toBe('Request created');
    expect(s.body).toBe('Waiting for a demo driver to accept. Nothing real has been dispatched.');
  });
  it('knows which statuses are active and cancellable', () => {
    expect(isActive('submitted')).toBe(true);
    expect(isActive('cancelled')).toBe(false);
    expect(isActive('completed')).toBe(false);
    expect(canCancel('submitted')).toBe(true);
    expect(canCancel('en_route')).toBe(true);
    expect(canCancel('arrived')).toBe(false);
    expect(canCancel('cancelled')).toBe(false);
  });
  it('splits active and past', () => {
    const r = splitRequests([{ status: 'submitted' as const }, { status: 'cancelled' as const }, { status: 'completed' as const }]);
    expect(r.active).toHaveLength(1);
    expect(r.past).toHaveLength(2);
  });
});

describe('formatting', () => {
  const now = new Date(2026, 10, 26, 20, 0);
  it('formats today, yesterday and older times', () => {
    expect(formatRequestTime(new Date(2026, 10, 26, 9, 5).toISOString(), now)).toBe('Today, 9:05 AM');
    expect(formatRequestTime(new Date(2026, 10, 25, 16, 30).toISOString(), now)).toBe('Yesterday, 4:30 PM');
    expect(formatRequestTime(new Date(2026, 10, 12, 0, 7).toISOString(), now)).toBe('12 Nov, 12:07 AM');
    expect(formatRequestTime('nonsense', now)).toBe('Unknown time');
  });
  it('builds addresses without blanks or repeats', () => {
    expect(buildAddressFromParts(['24 Oak Avenue', null, 'Riverside', 'riverside', ' Bengaluru '])).toBe('24 Oak Avenue, Riverside, Bengaluru');
    expect(buildAddressFromParts([null, ''])).toBe('');
  });
  it('labels coordinates and types', () => {
    expect(coordinatesLabel(12.971599, 77.594566)).toBe('Current location (12.97160, 77.59457)');
    expect(typeLabel('pregnancy')).toBe('Pregnancy');
    expect(typeLabel('zzz')).toBe('Emergency');
  });
});
