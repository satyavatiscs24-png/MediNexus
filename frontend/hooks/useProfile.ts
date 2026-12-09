import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { fetchProfile, fetchRoles, ProfileError, type UserProfile } from '@/services/profile';
import {
  resolveEmail,
  resolveFullName,
  resolvePhone,
} from '@/utils/profile';

export type ProfileStatus = 'loading' | 'ready' | 'error';

/**
 * The signed-in person's details.
 * `fullName`, `email` and `phone` are available at once from the Supabase session (sign-up metadata),
 * and are replaced by the database row as soon as it loads. `status` and `error` describe the database fetch.
 */
export function useProfile() {
  const { session } = useAuth();
  const user = session?.user ?? null;
  const userId = user?.id ?? null;
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [status, setStatus] = useState<ProfileStatus>('loading');
  const [error, setError] = useState<ProfileError | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!userId) {
      setProfile(null);
      setRoles([]);
      setStatus('ready');
      return;
    }
    let active = true;
    setStatus('loading');
    setError(null);
    Promise.all([fetchProfile(userId), fetchRoles(userId).catch(() => [] as string[])])
      .then(([p, r]) => {
        if (!active) return;
        setProfile(p);
        setRoles(r);
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(e instanceof ProfileError ? e : new ProfileError('unknown', 'Something went wrong. Please try again.'));
        setStatus('error');
      });
    return () => {
      active = false;
    };
  }, [userId, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  return {
    userId,
    profile,
    roles,
    status,
    error,
    refresh,
    fullName: resolveFullName(profile, user),
    email: resolveEmail(profile, user),
    phone: resolvePhone(profile, user),
    homeAddress: profile?.home_address ?? '',
    city: profile?.city ?? '',
    state: profile?.state ?? '',
    pinCode: profile?.pin_code ?? '',
    emailVerified: Boolean(user?.email_confirmed_at),
    phoneVerified: Boolean(user?.phone_confirmed_at),
  };
}
