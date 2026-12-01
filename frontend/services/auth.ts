import type { Session } from '@supabase/supabase-js';
import { config } from './config';
import { supabase } from './supabase';
import { AuthFailure, mapAuthError } from './authErrors';
import { classifyIdentifier, identifierToPhone } from '@/utils/validation';

/**
 * Thin wrapper over Supabase Auth. Nothing here is simulated: every function calls the real
 * provider, and when Supabase is not configured they throw AuthFailure('not_configured').
 */

function client() {
  if (!supabase) throw new AuthFailure('not_configured');
  return supabase.auth;
}

export interface SignUpInput {
  fullName: string;
  email: string;
  /** E.164, for example +919876543210. */
  phone: string;
  password: string;
}

/** Creates the account. The provider then sends a 6-digit code to the email (or the phone in SMS mode). */
export async function signUp(input: SignUpInput): Promise<void> {
  const auth = client();
  const email = input.email.trim().toLowerCase();
  const data = { full_name: input.fullName.trim(), phone: input.phone, email };
  try {
    const result =
      config.otpChannel === 'sms'
        ? await auth.signUp({ phone: input.phone, password: input.password, options: { data } })
        : await auth.signUp({ email, password: input.password, options: { data } });
    if (result.error) throw result.error;

    // Supabase returns a user with no identities when the address is already registered.
    const identities = result.data.user?.identities;
    if (Array.isArray(identities) && identities.length === 0) throw new AuthFailure('user_exists');

    // A session at this point means "Confirm email" is off, so no code will ever be sent.
    if (result.data.session) {
      await auth.signOut({ scope: 'local' });
      throw new AuthFailure('misconfigured');
    }
  } catch (e) {
    throw mapAuthError(e);
  }
}

/** Confirms the sign-up code, then signs out so the person logs in (Figma screen 05 "Continue to Login"). */
export async function verifySignupOtp(contact: string, token: string): Promise<void> {
  const auth = client();
  try {
    const { error } = contact.includes('@')
      ? await auth.verifyOtp({ email: contact, token, type: 'signup' })
      : await auth.verifyOtp({ phone: contact, token, type: 'sms' });
    if (error) throw error;
    await auth.signOut({ scope: 'local' });
  } catch (e) {
    throw mapAuthError(e);
  }
}

export async function resendSignupOtp(contact: string): Promise<void> {
  const auth = client();
  try {
    const { error } = contact.includes('@')
      ? await auth.resend({ type: 'signup', email: contact })
      : await auth.resend({ type: 'sms', phone: contact });
    if (error) throw error;
  } catch (e) {
    throw mapAuthError(e);
  }
}

/** Logs in with an email or a mobile number plus password. */
export async function signIn(identifier: string, password: string): Promise<Session> {
  const auth = client();
  try {
    const kind = classifyIdentifier(identifier);
    if (kind === 'invalid') throw new AuthFailure('invalid_credentials');
    const { data, error } =
      kind === 'email'
        ? await auth.signInWithPassword({ email: identifier.trim().toLowerCase(), password })
        : await auth.signInWithPassword({
            phone: identifierToPhone(identifier, config.defaultDialCode),
            password,
          });
    if (error) throw error;
    return data.session;
  } catch (e) {
    throw mapAuthError(e);
  }
}

export interface RecoveryTarget {
  /** Normalised email, or E.164 phone. */
  contact: string;
}

/**
 * Sends a reset code. Errors that would reveal whether an account exists are swallowed, so the
 * screen can always say "If an account matches ..., a code is on its way" (as in Figma).
 */
export async function requestPasswordReset(identifier: string): Promise<RecoveryTarget> {
  const auth = client();
  const kind = classifyIdentifier(identifier);
  if (kind === 'invalid') throw new AuthFailure('invalid_credentials', 'Enter the email or mobile number you registered with.');
  const contact =
    kind === 'email' ? identifier.trim().toLowerCase() : identifierToPhone(identifier, config.defaultDialCode);
  try {
    const { error } =
      kind === 'email'
        ? await auth.resetPasswordForEmail(contact)
        : await auth.signInWithOtp({ phone: contact, options: { shouldCreateUser: false } });
    if (error) throw error;
  } catch (e) {
    const failure = mapAuthError(e);
    const surfaced = ['network', 'rate_limited', 'not_configured', 'provider_unavailable'];
    if (surfaced.includes(failure.code)) throw failure;
  }
  return { contact };
}

/** Checks the reset code. On success the provider opens a short session used only to set a new password. */
export async function verifyRecoveryOtp(contact: string, token: string): Promise<void> {
  const auth = client();
  try {
    const { error } = contact.includes('@')
      ? await auth.verifyOtp({ email: contact, token, type: 'recovery' })
      : await auth.verifyOtp({ phone: contact, token, type: 'sms' });
    if (error) throw error;
  } catch (e) {
    throw mapAuthError(e);
  }
}

/** Saves the new password, then signs out so the person logs in with it. */
export async function setNewPassword(password: string): Promise<void> {
  const auth = client();
  try {
    const { error } = await auth.updateUser({ password });
    if (error) throw error;
    await auth.signOut({ scope: 'local' });
  } catch (e) {
    throw mapAuthError(e);
  }
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (e) {
    throw mapAuthError(e);
  }
}
