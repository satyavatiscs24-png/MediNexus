/** Maps Supabase auth errors to safe, readable messages. Pure code, no native imports. */

export type AuthErrorCode =
  | 'not_configured'
  | 'misconfigured'
  | 'invalid_credentials'
  | 'not_confirmed'
  | 'user_exists'
  | 'weak_password'
  | 'same_password'
  | 'otp_invalid'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'network'
  | 'unknown';

const MESSAGES: Record<AuthErrorCode, string> = {
  not_configured:
    'Sign-in is not set up yet. Add your Supabase URL and key to frontend/.env, then restart the app.',
  misconfigured:
    'Your Supabase project is not sending verification codes. Turn on "Confirm email" in Authentication settings.',
  invalid_credentials: 'The email, mobile number or password is not correct. Please try again.',
  not_confirmed: 'This account is not verified yet. Enter the code we sent to finish signing up.',
  user_exists: 'An account with these details already exists. Try logging in instead.',
  weak_password: 'That password is too weak. Use at least 8 characters with upper and lower case letters and a number or symbol.',
  same_password: "Choose a password you haven't used for this account before.",
  otp_invalid: "That code doesn't match or has expired. Check all six digits, or request a new code.",
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
  provider_unavailable: 'Mobile (SMS) verification is not set up for this project. Use your email instead.',
  network: 'Could not reach the server. Check your internet connection and try again.',
  unknown: 'Something went wrong. Please try again.',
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
  if (code === 'same_password') return new AuthFailure('same_password');
  if (code === 'weak_password' || msg.includes('password should be')) return new AuthFailure('weak_password');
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
