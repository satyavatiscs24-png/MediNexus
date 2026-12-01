/**
 * Pure route, distance, GPS interpolation, and simulated traffic-signal-priority helpers (Phase 8).
 * Nothing here touches real traffic infrastructure; signals and playback routes are labeled demonstrations.
 */

export interface LatLng {
  latitude: number;
  longitude: number;
}

export type SignalPriorityState = 'normal' | 'approaching' | 'preempted_green' | 'cleared';

export interface CorridorSignal {
  id: string;
  name: string;
  corridor: string;
  coordinate: LatLng;
  routeFraction: number;
  distanceMeters: number;
  state: SignalPriorityState;
  isDemo: true;
}

export interface InterpolatedPosition {
  coordinate: LatLng;
  bearingDeg: number;
  remainingMeters: number;
}

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const DEMO_PICKUP_POINT: LatLng = { latitude: 12.9612, longitude: 77.5855 };
export const DEMO_HOSPITAL_POINT: LatLng = { latitude: 12.9765, longitude: 77.6095 };

/** Great-circle distance in meters between two WGS84 coordinates. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.latitude - a.latitude) * DEG_TO_RAD;
  const dLon = (b.longitude - a.longitude) * DEG_TO_RAD;
  const lat1 = a.latitude * DEG_TO_RAD;
  const lat2 = b.latitude * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing in degrees (0-360, clockwise from North) from point a to b. */
export function bearingDegrees(a: LatLng, b: LatLng): number {
  const lat1 = a.latitude * DEG_TO_RAD;
  const lat2 = b.latitude * DEG_TO_RAD;
  const dLon = (b.longitude - a.longitude) * DEG_TO_RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

/** Sum of segment lengths along a polyline in meters. */
export function routeLengthMeters(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1], points[i]);
  }
  return total;
}

/**
 * Deterministic multi-segment fallback corridor when OSRM is unreachable or offline.
 * Adds slight arterial bends so the route stays visually legible on the map.
 */
export function buildFallbackRoute(origin: LatLng, destination: LatLng, steps = 12): LatLng[] {
  const count = Math.max(2, steps);
  const dLat = destination.latitude - origin.latitude;
  const dLon = destination.longitude - origin.longitude;
  const out: LatLng[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const wave = Math.sin(t * Math.PI) * 0.08;
    out.push({
      latitude: origin.latitude + dLat * t + dLon * wave,
      longitude: origin.longitude + dLon * t - dLat * wave,
    });
  }
  return out;
}

/** Position, heading, and remaining route distance at normalized progress [0, 1]. */
export function interpolateAlongRoute(points: readonly LatLng[], rawProgress: number): InterpolatedPosition {
  if (points.length === 0) {
    return { coordinate: DEMO_PICKUP_POINT, bearingDeg: 0, remainingMeters: 0 };
  }
  if (points.length === 1) {
    return { coordinate: points[0], bearingDeg: 0, remainingMeters: 0 };
  }
  const progress = Math.max(0, Math.min(1, rawProgress));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const len = haversineMeters(points[i - 1], points[i]);
    segLengths.push(len);
    total += len;
  }
  if (total <= 0) {
    return { coordinate: points[0], bearingDeg: 0, remainingMeters: 0 };
  }
  const target = progress * total;
  let walked = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const seg = segLengths[i];
    if (walked + seg >= target || i === segLengths.length - 1) {
      const ratio = seg > 0 ? Math.max(0, Math.min(1, (target - walked) / seg)) : 0;
      const start = points[i];
      const end = points[i + 1];
      return {
        coordinate: {
          latitude: start.latitude + (end.latitude - start.latitude) * ratio,
          longitude: start.longitude + (end.longitude - start.longitude) * ratio,
        },
        bearingDeg: bearingDegrees(start, end),
        remainingMeters: Math.max(0, total - target),
      };
    }
    walked += seg;
  }
  const last = points[points.length - 1];
  return { coordinate: last, bearingDeg: bearingDegrees(points[points.length - 2], last), remainingMeters: 0 };
}

/** Places 3 simulated intersections along the route and evaluates green-corridor preemption states. */
export function evaluateCorridorSignals(
  points: readonly LatLng[],
  ambulanceProgress: number,
  preemptionEnabled = true,
): CorridorSignal[] {
  if (points.length < 2) return [];
  const specs = [
    { id: 'sig-1', name: 'Cubbon Junction (Demo)', corridor: 'Primary Sector', fraction: 0.25 },
    { id: 'sig-2', name: 'MG Road Signal (Demo)', corridor: 'Midtown Avenue', fraction: 0.55 },
    { id: 'sig-3', name: 'Hospital Gate Signal (Demo)', corridor: 'Hospital Approach', fraction: 0.82 },
  ] as const;

  const currentPos = interpolateAlongRoute(points, ambulanceProgress).coordinate;
  return specs.map((spec) => {
    const signalPos = interpolateAlongRoute(points, spec.fraction).coordinate;
    const dist = Math.round(haversineMeters(currentPos, signalPos));
    const delta = spec.fraction - ambulanceProgress;
    let state: SignalPriorityState = 'normal';
    if (delta < -0.06) {
      state = 'cleared';
    } else if (preemptionEnabled && (dist <= 450 || (delta >= -0.06 && delta <= 0.14))) {
      state = 'preempted_green';
    } else if (delta > 0.14 && delta <= 0.3) {
      state = 'approaching';
    }
    return {
      id: spec.id,
      name: spec.name,
      corridor: spec.corridor,
      coordinate: signalPos,
      routeFraction: spec.fraction,
      distanceMeters: dist,
      state,
      isDemo: true,
    };
  });
}

export function estimateEtaMinutes(remainingMeters: number, speedKmh = 36): number {
  if (remainingMeters <= 25) return 1;
  const safeSpeed = Math.max(10, speedKmh);
  const mins = (remainingMeters / 1000 / safeSpeed) * 60;
  return Math.max(1, Math.round(mins));
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(0, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function signalStatusInfo(state: SignalPriorityState): {
  label: string;
  tone: 'success' | 'warning' | 'info' | 'neutral';
  markerColor: string;
} {
  switch (state) {
    case 'preempted_green':
      return { label: 'GREEN WAVE (DEMO)', tone: 'success', markerColor: '#16A36A' };
    case 'approaching':
      return { label: 'QUEUED NEXT', tone: 'warning', markerColor: '#D97706' };
    case 'cleared':
      return { label: 'CLEARED', tone: 'info', markerColor: '#2563EB' };
    case 'normal':
    default:
      return { label: 'NORMAL CYCLE', tone: 'neutral', markerColor: '#E53935' };
  }
}

/** Bounding region covering all provided coordinates with sensible padding. */
export function fitRegion(points: readonly LatLng[]) {
  const valid = points.length > 0 ? points : [DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT];
  let minLat = valid[0].latitude;
  let maxLat = valid[0].latitude;
  let minLon = valid[0].longitude;
  let maxLon = valid[0].longitude;
  for (const pt of valid) {
    if (pt.latitude < minLat) minLat = pt.latitude;
    if (pt.latitude > maxLat) maxLat = pt.latitude;
    if (pt.longitude < minLon) minLon = pt.longitude;
    if (pt.longitude > maxLon) maxLon = pt.longitude;
  }
  const latDelta = Math.max(0.015, (maxLat - minLat) * 1.45);
  const lonDelta = Math.max(0.015, (maxLon - minLon) * 1.45);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    latitudeDelta: latDelta,
    longitudeDelta: lonDelta,
  };
}
