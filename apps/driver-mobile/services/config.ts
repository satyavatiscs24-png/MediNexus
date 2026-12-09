import { APP_IDENTITIES, OPERATIONAL_DEFAULTS } from '@lifesaver/shared-config';

const rawChannel = (process.env.EXPO_PUBLIC_OTP_CHANNEL?.trim().toLowerCase() ?? 'email');

export const driverConfig = {
  appIdentity: APP_IDENTITIES['driver-mobile'],
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '',
  apiUrl: (process.env.EXPO_PUBLIC_API_URL?.trim() ?? 'http://localhost:8000').replace(/\/+$/, ''),
  otpChannel: (rawChannel === 'sms' ? 'sms' : 'email') as 'email' | 'sms',
  defaultDialCode: process.env.EXPO_PUBLIC_DEFAULT_DIAL_CODE?.trim() || '+91',
  allowSimulatedGps: (process.env.EXPO_PUBLIC_ALLOW_SIMULATED_GPS ?? 'true').toLowerCase() === 'true',
  dispatchSupportPhone: process.env.EXPO_PUBLIC_DISPATCH_SUPPORT_PHONE?.trim() ?? '',
  offerTimeoutSeconds: OPERATIONAL_DEFAULTS.requestOfferTimeoutSeconds,
  nearbyRadiusKm: OPERATIONAL_DEFAULTS.nearbyDriverRadiusKm,
} as const;

export function isSupabaseConfigured(): boolean {
  return driverConfig.supabaseUrl.length > 0 && driverConfig.supabaseAnonKey.length > 0;
}
