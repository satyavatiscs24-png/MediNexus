/** Central place for environment-driven settings. Only EXPO_PUBLIC_* values reach the app. */
export type OtpChannel = 'email' | 'sms';

export const config = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000',
  /** Development only: skips the login gate so all screens can be previewed. */
  devBypassAuth: process.env.EXPO_PUBLIC_DEV_BYPASS_AUTH === 'true',
  /**
   * How new accounts are verified.
   * "email" works on a free Supabase project. "sms" needs an SMS provider (for example Twilio).
   */
  otpChannel: (process.env.EXPO_PUBLIC_OTP_CHANNEL === 'sms' ? 'sms' : 'email') as OtpChannel,
  /** Country code preselected on the sign-up mobile field. */
  defaultDialCode: process.env.EXPO_PUBLIC_DEFAULT_DIAL_CODE ?? '+91',
};

export const isSupabaseConfigured = (): boolean =>
  config.supabaseUrl.length > 0 && config.supabaseAnonKey.length > 0;
