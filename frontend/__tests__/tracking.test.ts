import {
  bearingDegrees,
  buildFallbackRoute,
  DEMO_HOSPITAL_POINT,
  DEMO_PICKUP_POINT,
  estimateEtaMinutes,
  evaluateCorridorSignals,
  fitRegion,
  formatDistance,
  haversineMeters,
  interpolateAlongRoute,
  routeLengthMeters,
  signalStatusInfo,
} from '@/utils/tracking';

describe('Phase 8 tracking geometry & signal simulation helpers', () => {
  it('computes positive distance and valid compass bearing', () => {
    const d = haversineMeters(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT);
    expect(d).toBeGreaterThan(2000);
    expect(d).toBeLessThan(5000);

    const brg = bearingDegrees(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT);
    expect(brg).toBeGreaterThanOrEqual(0);
    expect(brg).toBeLessThan(360);
  });

  it('builds fallback corridor and interpolates smoothly along progress', () => {
    const route = buildFallbackRoute(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT, 10);
    expect(route).toHaveLength(11);
    expect(routeLengthMeters(route)).toBeGreaterThanOrEqual(haversineMeters(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT));

    const start = interpolateAlongRoute(route, 0);
    const mid = interpolateAlongRoute(route, 0.5);
    const end = interpolateAlongRoute(route, 1);

    expect(start.coordinate.latitude).toBeCloseTo(DEMO_PICKUP_POINT.latitude, 5);
    expect(mid.remainingMeters).toBeLessThan(start.remainingMeters);
    expect(end.remainingMeters).toBe(0);
  });

  it('evaluates traffic signal priority states along corridor', () => {
    const route = buildFallbackRoute(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT, 12);
    const preempted = evaluateCorridorSignals(route, 0.25, true);
    expect(preempted[0].state).toBe('preempted_green');
    expect(preempted[2].state).toBe('normal');

    const atThird = evaluateCorridorSignals(route, 0.8, true);
    expect(atThird[0].state).toBe('cleared');
    expect(atThird[1].state).toBe('cleared');
    expect(atThird[2].state).toBe('preempted_green');

    const passedAll = evaluateCorridorSignals(route, 0.95, true);
    expect(passedAll.every((s) => s.state === 'cleared')).toBe(true);

    const disabled = evaluateCorridorSignals(route, 0.25, false);
    expect(disabled.every((s) => s.state !== 'preempted_green')).toBe(true);
  });

  it('formats distance, ETA, signal badges, and map bounds cleanly', () => {
    expect(formatDistance(420)).toBe('420 m');
    expect(formatDistance(2450)).toBe('2.5 km');
    expect(estimateEtaMinutes(3000, 30)).toBe(6);
    expect(signalStatusInfo('preempted_green').tone).toBe('success');

    const region = fitRegion([DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT]);
    expect(region.latitudeDelta).toBeGreaterThan(0.014);
    expect(region.longitudeDelta).toBeGreaterThan(0.014);
  });
});
