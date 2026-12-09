import {
  DEFAULT_USER_ORIGIN,
  DEMO_HOSPITALS,
  filterHospitals,
  formatDistanceMeters,
  hospitalAvailabilityInfo,
  rankHospitalsByDistance,
  searchNearbySuitableHospitals,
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

  it('searches suitable verified hospitals strictly in 500 m -> 1 km -> 2 km tiers and never beyond 2 km', () => {
    const origin = { latitude: 12.3, longitude: 76.65 };
    const mk = (id: string, name: string, dLat: number, ready = true) => ({
      ...DEMO_HOSPITALS[0],
      id,
      name,
      latitude: origin.latitude + dLat,
      longitude: origin.longitude,
      isAcceptingEmergencies: ready,
      isReadinessConfirmed: ready,
      acceptanceStatus: ready ? ('accepting' as const) : ('diverting' as const),
      edAvailable: ready,
      doctorsAvailable: ready ? 2 : 0,
      oxygenReady: ready,
      equipmentReady: ready,
      temporaryOverload: false,
    });

    const h300 = mk('h-300', 'H 300m', 0.0027, true);
    const h800 = mk('h-800', 'H 800m', 0.0072, true);
    const h1600 = mk('h-1600', 'H 1600m', 0.0144, true);
    const h2500 = mk('h-2500', 'H 2500m', 0.0225, true);

    const t1 = searchNearbySuitableHospitals([h2500, h1600, h800, h300], origin, 'heart_breathing');
    expect(t1.radiusMeters).toBe(500);
    expect(t1.expanded).toBe(false);
    expect(t1.hospitals.map((h) => h.id)).toEqual(['h-300']);
    expect(formatDistanceMeters(t1.hospitals[0].distanceMeters)).toMatch(/m$/);

    const t2 = searchNearbySuitableHospitals([h2500, h1600, h800, mk('h-300', 'H 300m', 0.0027, false)], origin, 'heart_breathing');
    expect(t2.radiusMeters).toBe(1000);
    expect(t2.expanded).toBe(true);
    expect(t2.hospitals.map((h) => h.id)).toEqual(['h-800']);

    const t3 = searchNearbySuitableHospitals([h2500, h1600], origin, 'heart_breathing');
    expect(t3.radiusMeters).toBe(2000);
    expect(t3.hospitals.map((h) => h.id)).toEqual(['h-1600']);

    const empty2km = searchNearbySuitableHospitals([h2500], origin, 'heart_breathing');
    expect(empty2km.radiusMeters).toBe(2000);
    expect(empty2km.hospitals).toHaveLength(0);
    expect(empty2km.fallbackRequired).toBe(true);
  });
});
