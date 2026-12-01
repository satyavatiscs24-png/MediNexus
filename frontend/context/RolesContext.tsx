import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { fetchRoles } from '@/services/profile';

export type RolesStatus = 'loading' | 'ready' | 'error';
interface RolesState {
  roles: string[];
  status: RolesStatus;
  refresh: () => void;
}

const RolesContext = createContext<RolesState>({ roles: [], status: 'loading', refresh: () => undefined });

/**
 * The signed-in person's roles from the database (user_roles). Used only to choose which workspaces to show;
 * the database enforces access with Row Level Security regardless of what the app displays.
 */
export function RolesProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user?.id ?? null;
  const [roles, setRoles] = useState<string[]>([]);
  const [rawStatus, setStatus] = useState<RolesStatus>('loading');
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!userId) {
      setRoles([]);
      setLoadedFor(null);
      setStatus('ready');
      return;
    }
    let active = true;
    setStatus('loading');
    fetchRoles(userId)
      .then((r) => {
        if (!active) return;
        setRoles(r);
        setLoadedFor(userId);
        setStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        setRoles([]);
        setLoadedFor(userId);
        setStatus('error');
      });
    return () => {
      active = false;
    };
  }, [userId, tick]);

  // Never report 'ready' for a different person than the one the roles were loaded for (sign-out then sign-in as someone else).
  const status: RolesStatus = userId && loadedFor !== userId ? 'loading' : rawStatus;
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const value = useMemo(() => ({ roles, status, refresh }), [roles, status, refresh]);
  return <RolesContext.Provider value={value}>{children}</RolesContext.Provider>;
}

export const useRoles = (): RolesState => useContext(RolesContext);
