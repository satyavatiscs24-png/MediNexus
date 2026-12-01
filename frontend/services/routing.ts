import { buildFallbackRoute, routeLengthMeters, type LatLng } from '@/utils/tracking';

export interface DrivingRoute {
  points: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  source: 'osrm' | 'fallback';
}

interface OsrmResponse {
  code?: string;
  routes?: {
    distance?: number;
    duration?: number;
    geometry?: {
      coordinates?: [number, number][];
    };
  }[];
}

const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
const TIMEOUT_MS = 4500;

/**
 * Queries public OSRM driving route between two coordinates and falls back cleanly
 * to a deterministic corridor polyline when offline or timed out.
 */
export async function fetchDrivingRoute(origin: LatLng, destination: LatLng): Promise<DrivingRoute> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const url = `${OSRM_BASE}/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const json = (await res.json()) as OsrmResponse;
    const first = json.routes?.[0];
    const coords = first?.geometry?.coordinates;
    if (json.code !== 'Ok' || !coords || coords.length < 2) {
      throw new Error('OSRM route unavailable');
    }
    const points: LatLng[] = coords.map(([longitude, latitude]) => ({ latitude, longitude }));
    const distanceMeters = typeof first?.distance === 'number' ? first.distance : routeLengthMeters(points);
    const durationSeconds = typeof first?.duration === 'number' ? first.duration : Math.round(distanceMeters / 10);
    return { points, distanceMeters, durationSeconds, source: 'osrm' };
  } catch {
    const points = buildFallbackRoute(origin, destination);
    const distanceMeters = routeLengthMeters(points);
    const durationSeconds = Math.max(60, Math.round(distanceMeters / 10));
    return { points, distanceMeters, durationSeconds, source: 'fallback' };
  } finally {
    clearTimeout(timer);
  }
}
