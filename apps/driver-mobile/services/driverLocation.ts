import * as Location from 'expo-location';
import { driverConfig } from './config';

export type DriverLocationSource = 'gps' | 'demo';

export type LocationProblemCode =
  | 'permission_denied'
  | 'services_off'
  | 'timeout'
  | 'unavailable'
  | 'demo_disabled';

export class DriverLocationError extends Error {
  constructor(
    public code: LocationProblemCode,
    message: string,
  ) {
    super(message);
    this.name = 'DriverLocationError';
  }
}

export interface CoordinatesFix {
  latitude: number;
  longitude: number;
  heading: number | null;
  speedKmh: number | null;
  source: DriverLocationSource;
  recordedAt: string;
}

const DEFAULT_DEMO_ORIGIN = { latitude: 12.9716, longitude: 77.5946 };

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateEtaMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 2;
  return Math.max(2, Math.round(distanceKm * 2.6) + 2);
}

/**
 * Captures a real foreground GPS fix from the physical device.
 * Never returns simulated coordinates on permission denial, disabled GPS, or timeout.
 */
export async function captureRealDeviceGpsFix(): Promise<CoordinatesFix> {
  const enabled = await Location.hasServicesEnabledAsync().catch(() => false);
  if (!enabled) {
    throw new DriverLocationError(
      'services_off',
      'Location services (GPS) are turned off on this device. Enable GPS to share real location.',
    );
  }

  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    throw new DriverLocationError(
      'permission_denied',
      'Foreground location permission was denied. Enable permission or explicitly choose Demo Simulation Mode.',
    );
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new DriverLocationError('timeout', 'Timed out waiting for a real GPS fix.')),
          10000,
        );
      }),
    ]);
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      heading: typeof pos.coords.heading === 'number' && pos.coords.heading >= 0 ? pos.coords.heading : null,
      speedKmh: typeof pos.coords.speed === 'number' && pos.coords.speed >= 0 ? Math.round(pos.coords.speed * 3.6) : null,
      source: 'gps',
      recordedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof DriverLocationError) throw err;
    throw new DriverLocationError('unavailable', 'Could not read device GPS coordinates.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Produces explicitly labelled demonstration ambulance telemetry (`source: 'demo'`)
 * advancing smoothly toward an optional target coordinate for college demonstrations.
 */
export function buildDemoSimulatedFix(
  step: number,
  current?: { latitude: number; longitude: number } | null,
  target?: { latitude: number; longitude: number } | null,
): CoordinatesFix {
  if (!driverConfig.allowSimulatedGps) {
    throw new DriverLocationError('demo_disabled', 'Demo simulation GPS is disabled by environment configuration.');
  }

  const base = current ?? DEFAULT_DEMO_ORIGIN;
  if (target) {
    const nextLat = Number((base.latitude + (target.latitude - base.latitude) * 0.25).toFixed(6));
    const nextLon = Number((base.longitude + (target.longitude - base.longitude) * 0.25).toFixed(6));
    return {
      latitude: nextLat,
      longitude: nextLon,
      heading: 72,
      speedKmh: 38,
      source: 'demo',
      recordedAt: new Date().toISOString(),
    };
  }

  const offset = ((step % 12) + 1) * 0.0008;
  return {
    latitude: Number((base.latitude + offset * 0.6).toFixed(6)),
    longitude: Number((base.longitude + offset * 0.9).toFixed(6)),
    heading: 65,
    speedKmh: 34,
    source: 'demo',
    recordedAt: new Date().toISOString(),
  };
}
