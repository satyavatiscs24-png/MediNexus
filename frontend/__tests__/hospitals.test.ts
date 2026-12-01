import {
  DEFAULT_USER_ORIGIN,
  DEMO_HOSPITALS,
  filterHospitals,
  hospitalAvailabilityInfo,
  rankHospitalsByDistance,
} from '@/utils/hospitals';

describe('Phase 9 hospital directory & capacity helpers', () => {
  it('ranks demo hospitals nearest-first from reference coordinates', () => {
    const ranked = rankHospitalsByDistance(DEMO_HOSPITALS, DEFAULT_USER_ORIGIN);
    expect(ranked).toHaveLength(DEMO_HOSPITALS.length);
    expect(ranked[0].name).toBe('Demo City General Hospital');
    expect(ranked[0].distanceMeters).toBe(0);
    expect(ranked[1].distanceMeters!).toBeGreaterThan(0);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i].distanceMeters!).toBeGreaterThanOrEqual(ranked[i - 1].distanceMeters!);
    }
  });

  it('filters hospitals by capability chip and search query', () => {
    const ranked = rankHospitalsByDistance(DEMO_HOSPITALS, DEFAULT_USER_ORIGIN);
    expect(filterHospitals(ranked, 'trauma', '').every((h) => h.traumaAvailable)).toBe(true);
    expect(filterHospitals(ranked, 'icu', '').every((h) => h.icuAvailable > 0)).toBe(true);
    expect(filterHospitals(ranked, 'emergency', 'cardiac')).toHaveLength(1);
    expect(filterHospitals(ranked, 'all', 'nonexistent')).toHaveLength(0);
  });

  it('derives accurate bed availability pills', () => {
    expect(hospitalAvailabilityInfo(DEMO_HOSPITALS[0]).tone).toBe('success');
    expect(
      hospitalAvailabilityInfo({
        ...DEMO_HOSPITALS[0],
        emergencyAvailable: 1,
        icuAvailable: 0,
        generalAvailable: 2,
      }).tone,
    ).toBe('warning');
    expect(
      hospitalAvailabilityInfo({
        ...DEMO_HOSPITALS[0],
        emergencyAvailable: 0,
        icuAvailable: 0,
        generalAvailable: 0,
      }).label,
    ).toBe('Capacity Not Entered');
  });
});
