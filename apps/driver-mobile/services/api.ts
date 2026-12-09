import { LifeSaverApiClient, buildRoleAlertsWsUrl, buildTrackingWsUrl } from '@lifesaver/shared-api';
import { driverConfig } from './config';

let currentToken: string | null = null;

export function setDriverSessionToken(token: string | null): void {
  currentToken = token;
}

export const driverApiClient = new LifeSaverApiClient({
  baseUrl: driverConfig.apiUrl,
  getToken: () => currentToken,
});

export function getDriverAlertsWsUrl(driverId: string): string | null {
  if (!currentToken) return null;
  return buildRoleAlertsWsUrl(driverConfig.apiUrl, `driver:${driverId}`, currentToken);
}

export function getTripTrackingWsUrl(emergencyId: string): string | null {
  if (!currentToken) return null;
  return buildTrackingWsUrl(driverConfig.apiUrl, emergencyId, currentToken);
}
