import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { setDriverSessionToken } from '@/services/api';
import { signOutDriver } from '@/services/auth';
import { isSupabaseConfigured } from '@/services/config';
import {
  loadDriverEligibility,
  type DriverStatusSnapshot,
} from '@/services/driverRegistration';
import { supabase } from '@/services/supabase';

interface DriverAuthContextValue {
  configured: boolean;
  initializing: boolean;
  session: Session | null;
  user: User | null;
  statusLoading: boolean;
  statusError: string | null;
  snapshot: DriverStatusSnapshot | null;
  refreshDriverStatus: () => Promise<void>;
  signOut: () => Promise<void>;
}

const DriverAuthContext = createContext<DriverAuthContextValue | null>(null);

export function DriverAuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isSupabaseConfigured();
  const [initializing, setInitializing] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DriverStatusSnapshot | null>(null);

  const fetchEligibility = useCallback(async (activeSession: Session | null) => {
    if (!activeSession?.user) {
      setSnapshot(null);
      setStatusError(null);
      setDriverSessionToken(null);
      return;
    }

    setDriverSessionToken(activeSession.access_token);
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await loadDriverEligibility(activeSession.user.id);
      setSnapshot(next);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to load driver status.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!supabase) {
      setInitializing(false);
      return () => {};
    }

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        const s = data.session ?? null;
        setSession(s);
        setDriverSessionToken(s?.access_token ?? null);
        setInitializing(false);
        void fetchEligibility(s);
      })
      .catch(() => {
        if (!active) return;
        setInitializing(false);
      });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession ?? null);
      setDriverSessionToken(nextSession?.access_token ?? null);
      void fetchEligibility(nextSession ?? null);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [fetchEligibility]);

  const refreshDriverStatus = useCallback(async () => {
    await fetchEligibility(session);
  }, [fetchEligibility, session]);

  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid || !supabase) return () => {};

    const channel = supabase
      .channel(`driver-auth-status-${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'verification_records', filter: `submitted_by=eq.${uid}` },
        () => {
          void fetchEligibility(session);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'drivers', filter: `user_id=eq.${uid}` },
        () => {
          void fetchEligibility(session);
        },
      )
      .subscribe();

    const poll = snapshot?.eligibility === 'pending'
      ? setInterval(() => {
          void fetchEligibility(session);
        }, 12000)
      : null;

    return () => {
      if (poll) clearInterval(poll);
      void supabase?.removeChannel(channel);
    };
  }, [fetchEligibility, session, snapshot?.eligibility]);

  const signOut = useCallback(async () => {
    await signOutDriver();
    setDriverSessionToken(null);
    setSession(null);
    setSnapshot(null);
  }, []);

  return (
    <DriverAuthContext.Provider
      value={{
        configured,
        initializing,
        session,
        user: session?.user ?? null,
        statusLoading,
        statusError,
        snapshot,
        refreshDriverStatus,
        signOut,
      }}
    >
      {children}
    </DriverAuthContext.Provider>
  );
}

export function useDriverAuth(): DriverAuthContextValue {
  const ctx = useContext(DriverAuthContext);
  if (!ctx) {
    throw new Error('useDriverAuth must be used inside DriverAuthProvider');
  }
  return ctx;
}
