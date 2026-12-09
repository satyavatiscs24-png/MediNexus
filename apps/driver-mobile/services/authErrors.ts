export type AuthErrorCode =
  | 'not_configured'
  | 'misconfigured'
  | 'invalid_credentials'
  | 'not_confirmed'
  | 'user_exists'
  | 'weak_password'
  | 'otp_invalid'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'network'
  | 'unknown';

const MESSAGES: Record<AuthErrorCode, string> = {
  not_configured:
    'Supabase is not configured. Copy apps/driver-mobile/.env.example to .env with EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.',
  misconfigured:
    'Your Supabase project is not sending verification codes. Turn on "Confirm email" (or configure SMS OTP) in Authentication settings.',
  invalid_credentials: 'The email, mobile number or password is incorrect. Please try again.',
  not_confirmed: 'This account is not verified yet. Enter the 6-digit code sent to your contact.',
  user_exists: 'An account with these details already exists. Try signing in instead.',
  weak_password:
    'Use at least 8 characters with uppercase, lowercase letters, and a number or symbol.',
  otp_invalid: "That code is invalid or has expired. Check all six digits or request a new code.",
  rate_limited: 'Too many attempts. Please wait a few minutes before trying again.',
  provider_unavailable:
    'Mobile SMS verification is not enabled on this Supabase project. Switch EXPO_PUBLIC_OTP_CHANNEL=email or verify via email.',
  network: 'Unable to reach LifeSaver services. Check your internet connection and try again.',
  unknown: 'Authentication failed. Please try again.',
};

export class AuthFailure extends Error {
  code: AuthErrorCode;

  constructor(code: AuthErrorCode, message?: string) {
    super(message ?? MESSAGES[code]);
    this.name = 'AuthFailure';
    this.code = code;
    Object.setPrototypeOf(this, AuthFailure.prototype);
  }
}

interface ErrorLike {
  code?: string;
  message?: string;
  status?: number;
  name?: string;
}

export function mapAuthError(err: unknown): AuthFailure {
  if (err instanceof AuthFailure) return err;
  const e = (err ?? {}) as ErrorLike;
  const code = (e.code ?? '').toLowerCase();
  const msg = (e.message ?? '').toLowerCase();

  if (code === 'invalid_credentials' || msg.includes('invalid login credentials')) {
    return new AuthFailure('invalid_credentials');
  }
  if (code === 'email_not_confirmed' || code === 'phone_not_confirmed' || msg.includes('not confirmed')) {
    return new AuthFailure('not_confirmed');
  }
  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    code === 'phone_exists' ||
    msg.includes('already registered')
  ) {
    return new AuthFailure('user_exists');
  }
  if (code === 'weak_password' || msg.includes('password should be')) {
    return new AuthFailure('weak_password');
  }
  if (
    code === 'otp_expired' ||
    code === 'otp_disabled' ||
    msg.includes('token has expired') ||
    (msg.includes('token') && msg.includes('invalid'))
  ) {
    return new AuthFailure('otp_invalid');
  }
  if (
    code === 'sms_send_failed' ||
    code === 'phone_provider_disabled' ||
    code === 'signup_disabled' ||
    msg.includes('unsupported phone provider')
  ) {
    return new AuthFailure('provider_unavailable');
  }
  if (e.status === 429 || code.startsWith('over_') || msg.includes('rate limit')) {
    return new AuthFailure('rate_limited');
  }
  if (
    e.name === 'AuthRetryableFetchError' ||
    msg.includes('network request failed') ||
    msg.includes('failed to fetch')
  ) {
    return new AuthFailure('network');
  }
  return new AuthFailure('unknown');
}
