import type { Session } from '@supabase/supabase-js';
import { AuthFailure, mapAuthError } from './authErrors';
import { driverConfig } from './config';
import { supabase } from './supabase';
import { classifyIdentifier, identifierToPhone } from './validation';

function authClient() {
  if (!supabase) throw new AuthFailure('not_configured');
  return supabase.auth;
}

export interface DriverSignUpInput {
  fullName: string;
  email: string;
  /** E.164 phone, e.g. +919876543210 */
  phone: string;
  password: string;
}

/**
 * Registers the Supabase user and triggers 6-digit OTP verification using the existing
 * LifeSaver OTP architecture (SMS phone OTP when EXPO_PUBLIC_OTP_CHANNEL=sms, otherwise email OTP).
 */
export async function signUpDriverAccount(input: DriverSignUpInput): Promise<{ contact: string; channel: 'email' | 'sms' }> {
  const auth = authClient();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const data = { full_name: input.fullName.trim(), phone, email };

  try {
    const useSms = driverConfig.otpChannel === 'sms';
    const result = useSms
      ? await auth.signUp({ phone, password: input.password, options: { data } })
      : await auth.signUp({ email, password: input.password, options: { data } });

    if (result.error) throw result.error;

    const identities = result.data.user?.identities;
    if (Array.isArray(identities) && identities.length === 0) {
      throw new AuthFailure('user_exists');
    }

    if (result.data.session) {
      await auth.signOut({ scope: 'local' });
      throw new AuthFailure('misconfigured');
    }

    return { contact: useSms ? phone : email, channel: useSms ? 'sms' : 'email' };
  } catch (err) {
    throw mapAuthError(err);
  }
}

/** Sends a direct 6-digit phone OTP sign-in challenge (passwordless phone OTP). */
export async function sendPhoneOtpSignIn(rawPhone: string): Promise<string> {
  const auth = authClient();
  const phone = identifierToPhone(rawPhone, driverConfig.defaultDialCode);
  try {
    const { error } = await auth.signInWithOtp({
      phone,
      options: { shouldCreateUser: false },
    });
    if (error) throw error;
    return phone;
  } catch (err) {
    throw mapAuthError(err);
  }
}

export async function verifyDriverOtp(
  contact: string,
  token: string,
  mode: 'signup' | 'phone_login' = 'signup',
): Promise<Session | null> {
  const auth = authClient();
  const cleanCode = token.trim();
  try {
    const res = contact.includes('@')
      ? await auth.verifyOtp({ email: contact, token: cleanCode, type: 'signup' })
      : await auth.verifyOtp({ phone: contact, token: cleanCode, type: 'sms' });

    if (res.error) throw res.error;
    if (mode === 'signup') {
      await auth.signOut({ scope: 'local' });
      return null;
    }
    return res.data.session ?? null;
  } catch (err) {
    throw mapAuthError(err);
  }
}

export async function resendDriverOtp(contact: string): Promise<void> {
  const auth = authClient();
  try {
    const { error } = contact.includes('@')
      ? await auth.resend({ type: 'signup', email: contact })
      : await auth.resend({ type: 'sms', phone: contact });
    if (error) throw error;
  } catch (err) {
    throw mapAuthError(err);
  }
}

export async function signInDriver(identifier: string, password: string): Promise<Session> {
  const auth = authClient();
  try {
    const kind = classifyIdentifier(identifier);
    if (kind === 'invalid') throw new AuthFailure('invalid_credentials');
    const { data, error } =
      kind === 'email'
        ? await auth.signInWithPassword({ email: identifier.trim().toLowerCase(), password })
        : await auth.signInWithPassword({
            phone: identifierToPhone(identifier, driverConfig.defaultDialCode),
            password,
          });
    if (error) throw error;
    if (!data.session) throw new AuthFailure('not_confirmed');
    return data.session;
  } catch (err) {
    throw mapAuthError(err);
  }
}

export async function signOutDriver(): Promise<void> {
  if (!supabase) return;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) throw error;
  } catch (err) {
    throw mapAuthError(err);
  }
}
