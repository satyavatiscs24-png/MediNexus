import { AuthFailure, mapAuthError } from '../services/authErrors';

describe('mapAuthError', () => {
  it('maps wrong credentials', () => {
    expect(mapAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }).code).toBe(
      'invalid_credentials',
    );
    expect(mapAuthError({ message: 'Invalid login credentials' }).code).toBe('invalid_credentials');
  });
  it('maps unverified accounts', () => {
    expect(mapAuthError({ code: 'email_not_confirmed' }).code).toBe('not_confirmed');
  });
  it('maps existing accounts', () => {
    expect(mapAuthError({ code: 'user_already_exists' }).code).toBe('user_exists');
    expect(mapAuthError({ message: 'User already registered' }).code).toBe('user_exists');
  });
  it('maps a bad or expired code (Supabase uses one error for both)', () => {
    expect(mapAuthError({ code: 'otp_expired', message: 'Token has expired or is invalid' }).code).toBe(
      'otp_invalid',
    );
  });
  it('maps reused and weak passwords', () => {
    expect(mapAuthError({ code: 'same_password' }).code).toBe('same_password');
    expect(mapAuthError({ code: 'weak_password' }).code).toBe('weak_password');
  });
  it('maps rate limits and network failures', () => {
    expect(mapAuthError({ status: 429, message: 'x' }).code).toBe('rate_limited');
    expect(mapAuthError({ code: 'over_email_send_rate_limit' }).code).toBe('rate_limited');
    expect(mapAuthError({ name: 'AuthRetryableFetchError', message: 'x' }).code).toBe('network');
    expect(mapAuthError(new Error('Network request failed')).code).toBe('network');
  });
  it('maps an unavailable SMS provider', () => {
    expect(mapAuthError({ code: 'sms_send_failed' }).code).toBe('provider_unavailable');
  });
  it('never leaks raw provider text for unknown errors', () => {
    const f = mapAuthError({ message: 'duplicate key value violates unique constraint "users_pkey"' });
    expect(f.code).toBe('unknown');
    expect(f.message).toBe('Something went wrong. Please try again.');
  });
  it('passes AuthFailure through unchanged', () => {
    const original = new AuthFailure('not_configured');
    expect(mapAuthError(original)).toBe(original);
  });
  it('handles null and undefined', () => {
    expect(mapAuthError(null).code).toBe('unknown');
    expect(mapAuthError(undefined).code).toBe('unknown');
  });
});
