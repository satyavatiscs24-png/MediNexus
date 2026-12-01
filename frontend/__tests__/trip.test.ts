import {
  ADMISSION_FLOW, JOURNEY, admissionLabel, capacitySourceLabel, demoPosition, formatEta, isActiveAdmission, isActiveJourney, isFinished,
  isOpenTrip, journeySteps, locationLabel, needsHospitalForNext, nextAdmissionAction, nextDriverStep, parseEta, priorityInfo, tripLabel,
  tripTone, validateCapacity, type TripStatus,
} from '../utils/trip';

describe('journey', () => {
  it('has the eight brief states in order with human labels', () => {
    expect(JOURNEY.map(tripLabel)).toEqual([
      'Assigned', 'Accepted', 'En route to pickup', 'Arrived at pickup', 'Patient onboard', 'En route to hospital', 'Arrived at hospital', 'Trip completed',
    ]);
  });
  it('steps forward one state at a time and stops at completed', () => {
    let s: TripStatus = 'accepted';
    const seen: TripStatus[] = [s];
    for (let i = 0; i < 10; i++) {
      const n = nextDriverStep(s);
      if (!n) break;
      s = n.next;
      seen.push(s);
    }
    expect(seen).toEqual(['accepted', 'en_route_pickup', 'arrived_pickup', 'patient_onboard', 'en_route_hospital', 'arrived_hospital', 'completed']);
    expect(nextDriverStep('completed')).toBe(null);
  });
  it('gives no driver step for assigned (accept/reject instead), rejected or cancelled', () => {
    expect(nextDriverStep('assigned')).toBe(null);
    expect(nextDriverStep('rejected')).toBe(null);
    expect(nextDriverStep('cancelled')).toBe(null);
  });
  it('classifies open, active and finished trips', () => {
    expect(isOpenTrip('assigned')).toBe(true);
    expect(isActiveJourney('assigned')).toBe(false);
    expect(isActiveJourney('en_route_pickup')).toBe(true);
    expect(isOpenTrip('completed')).toBe(false);
    expect(isFinished('rejected')).toBe(true);
    expect(isFinished('accepted')).toBe(false);
  });
  it('needs a hospital before heading to it', () => {
    expect(needsHospitalForNext('patient_onboard', null)).toBe(true);
    expect(needsHospitalForNext('patient_onboard', 'h1')).toBe(false);
    expect(needsHospitalForNext('accepted', null)).toBe(false);
  });
  it('marks steps done, current and upcoming', () => {
    const s = journeySteps('arrived_pickup').map((x) => x.state);
    expect(s).toEqual(['done', 'done', 'done', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(journeySteps('completed').every((x) => x.state === 'done')).toBe(true);
  });
  it('tones', () => {
    expect(tripTone('completed')).toBe('success');
    expect(tripTone('assigned')).toBe('warning');
    expect(tripTone('cancelled')).toBe('neutral');
  });
});

describe('hospital admission', () => {
  it('has the five brief states', () => {
    expect(ADMISSION_FLOW.map(admissionLabel)).toEqual(['Incoming patient', 'Hospital acknowledged', 'Ambulance arrived', 'Patient admitted', 'Emergency completed']);
  });
  it('offers acknowledge first, then admit only after arrival, then complete', () => {
    expect(nextAdmissionAction('incoming', false, 'en_route_hospital')).toEqual({ kind: 'acknowledge', label: 'Acknowledge incoming patient' });
    expect(nextAdmissionAction('acknowledged', true, 'en_route_hospital')).toBe(null); // waiting for the driver's arrival
    expect(nextAdmissionAction('ambulance_arrived', true, 'arrived_hospital')).toEqual({ kind: 'advance', next: 'admitted', label: 'Mark patient admitted' });
    expect(nextAdmissionAction('admitted', true, 'completed')).toEqual({ kind: 'advance', next: 'completed', label: 'Complete emergency' });
    expect(nextAdmissionAction('completed', true, 'completed')).toBe(null);
  });
  it('can still acknowledge after the ambulance arrived first', () => {
    expect(nextAdmissionAction('ambulance_arrived', false, 'arrived_hospital')?.kind).toBe('acknowledge');
  });
  it('offers nothing for a cancelled trip', () => {
    expect(nextAdmissionAction('incoming', false, 'cancelled')).toBe(null);
  });
  it('splits active from past', () => {
    expect(isActiveAdmission({ admission_status: 'incoming', trip_status: 'accepted' })).toBe(true);
    expect(isActiveAdmission({ admission_status: 'completed', trip_status: 'completed' })).toBe(false);
    expect(isActiveAdmission({ admission_status: 'incoming', trip_status: 'cancelled' })).toBe(false);
  });
});

describe('priority and ETA', () => {
  it('labels priority', () => {
    expect(priorityInfo('critical')).toEqual({ label: 'CRITICAL', tone: 'emergency' });
    expect(priorityInfo('medium').tone).toBe('info');
  });
  it('parses ETA minutes', () => {
    expect(parseEta('')).toEqual({ value: null });
    expect(parseEta(' 12 ')).toEqual({ value: 12 });
    expect(parseEta('0').error).toBeTruthy();
    expect(parseEta('601').error).toBeTruthy();
    expect(parseEta('ten').error).toBeTruthy();
  });
  it('never invents an ETA', () => {
    expect(formatEta(null)).toBe('ETA not provided');
    expect(formatEta(9)).toBe('9 min (driver estimate)');
  });
});

describe('location labels (no fake live tracking)', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  it('says nothing was shared when there is no position', () => {
    expect(locationLabel(null, null, now).fresh).toBe(false);
    expect(locationLabel(null, null, now).text).toBe('No location shared yet');
  });
  it('labels demonstration positions and never calls them live', () => {
    const l = locationLabel('demo', '2026-01-01T09:59:59Z', now);
    expect(l.text).toBe('Demonstration location · not real tracking');
    expect(l.fresh).toBe(false);
  });
  it('calls a recent real GPS fix live and an old one not live', () => {
    expect(locationLabel('gps', '2026-01-01T09:59:30Z', now)).toEqual({ text: 'Phone GPS · updated 30s ago', tone: 'success', fresh: true });
    const old = locationLabel('gps', '2026-01-01T09:50:00Z', now);
    expect(old.fresh).toBe(false);
    expect(old.text).toBe('Phone GPS · last seen 10 min ago (not live)');
  });
  it('demo positions are deterministic and move', () => {
    const a = demoPosition(1);
    const b = demoPosition(2, a);
    expect(a).toEqual({ latitude: 12.9734, longitude: 77.5955 });
    expect(locationLabel('gps', '2026-01-01T09:59:58Z', now).text).toBe('Phone GPS · updated just now');
    expect(b.latitude > a.latitude).toBe(true);
  });
});

describe('capacity', () => {
  const ok = { general_total: '40', general_available: '12', emergency_total: '10', emergency_available: '3', icu_total: '8', icu_available: '0' };
  it('accepts valid numbers', () => {
    const r = validateCapacity(ok);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.values.general_available).toBe(12);
  });
  it('rejects available above total', () => {
    const r = validateCapacity({ ...ok, icu_available: '9' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.icu_available).toBe('Available beds cannot be more than the total.');
  });
  it('rejects blanks, negatives and decimals', () => {
    for (const bad of ['', '-1', '2.5', 'abc', '12345']) {
      expect(validateCapacity({ ...ok, general_total: bad }).ok).toBe(false);
    }
  });
  it('labels data honestly', () => {
    expect(capacitySourceLabel('manual_demo', null).text).toBe('Not updated yet · no availability data');
    expect(capacitySourceLabel('manual_demo', '2026-01-01').text).toContain('demonstration data, not verified');
    expect(capacitySourceLabel('verified_integration', '2026-01-01').text).toBe('Verified hospital integration');
  });
});
