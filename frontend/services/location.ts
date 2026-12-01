import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { buildAddressFromParts, coordinatesLabel } from '@/utils/emergency';

/**
 * Device location for the pickup point. Foreground permission only; location is read once on request,
 * never tracked in the background. Needs the `expo-location` package.
 */

export type PermissionState = 'undetermined' | 'granted' | 'denied' | 'blocked';

export type LocationErrorCode = 'permission_denied' | 'services_off' | 'timeout' | 'unavailable';

export class LocationError extends Error {
  constructor(public code: LocationErrorCode, message: string) {
    super(message);
    this.name = 'LocationError';
  }
}

export interface Place {
  latitude: number;
  longitude: number;
  /** Metres, when the phone reports it. */
  accuracy?: number;
  address: string;
}

function toState(p: Location.LocationPermissionResponse): PermissionState {
  if (p.granted) return 'granted';
  if (p.status === Location.PermissionStatus.UNDETERMINED) return 'undetermined';
  return p.canAskAgain ? 'denied' : 'blocked';
}

export async function getPermissionState(): Promise<PermissionState> {
  return toState(await Location.getForegroundPermissionsAsync());
}

export async function requestPermission(): Promise<PermissionState> {
  return toState(await Location.requestForegroundPermissionsAsync());
}

export const openSettings = (): Promise<void> => Linking.openSettings();

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new LocationError('timeout', 'Location timed out.')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Asks for permission if needed, reads the position once, and tries to turn it into an address.
 * If the phone cannot reverse-geocode, the address is the coordinates, which the person can edit afterwards.
 */
export async function getCurrentPlace(): Promise<Place> {
  let state = await getPermissionState();
  if (state !== 'granted') state = await requestPermission();
  if (state !== 'granted') throw new LocationError('permission_denied', 'Location permission was not granted.');

  if (!(await Location.hasServicesEnabledAsync())) {
    throw new LocationError('services_off', 'Location services are turned off.');
  }

  let pos: Location.LocationObject;
  try {
    pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 15000);
  } catch (e) {
    if (e instanceof LocationError) throw e;
    throw new LocationError('unavailable', 'Could not read the location.');
  }

  const { latitude, longitude, accuracy } = pos.coords;
  let address = coordinatesLabel(latitude, longitude);
  try {
    const [a] = await withTimeout(Location.reverseGeocodeAsync({ latitude, longitude }), 8000);
    if (a) {
      const street = [a.streetNumber, a.street].filter(Boolean).join(' ') || a.name;
      const built = buildAddressFromParts([street, a.district, a.city, a.region, a.postalCode]);
      if (built) address = built;
    }
  } catch {
    // Keep the coordinates label.
  }
  return { latitude, longitude, accuracy: accuracy ?? undefined, address };
}

/** A bare position for the driver's location updates. Same permission and timeout handling as getCurrentPlace, no address lookup. */
export async function getDriverFix(): Promise<{ latitude: number; longitude: number; accuracy?: number }> {
  let state = await getPermissionState();
  if (state !== 'granted') state = await requestPermission();
  if (state !== 'granted') throw new LocationError('permission_denied', 'Location permission was not granted.');
  if (!(await Location.hasServicesEnabledAsync())) throw new LocationError('services_off', 'Location services are turned off.');
  try {
    const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 15000);
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined };
  } catch (e) {
    if (e instanceof LocationError) throw e;
    throw new LocationError('unavailable', 'Could not read the location.');
  }
}
