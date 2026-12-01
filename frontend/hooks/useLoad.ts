import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { mapOpsError, type OpsError } from '@/services/opsErrors';

export type LoadStatus = 'loading' | 'ready' | 'error';

/**
 * Loads data when the screen is focused and refreshes it on a timer while focused (no realtime subscription is used).
 * Background refreshes are silent: they never flash a spinner and a failed refresh keeps the last good data on screen.
 */
export function useLoad<T>(load: () => Promise<T>, opts: { intervalMs?: number; enabled?: boolean } = {}) {
  const { intervalMs, enabled = true } = opts;
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState<OpsError | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async (silent = false) => {
    if (!silent) setStatus((s) => (s === 'ready' ? s : 'loading'));
    try {
      const next = await loadRef.current();
      if (!alive.current) return;
      setData(next);
      setError(null);
      setStatus('ready');
    } catch (e) {
      if (!alive.current) return;
      setError(mapOpsError(e));
      if (!silent) setStatus('error');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return undefined;
      void reload();
      if (!intervalMs) return undefined;
      const id = setInterval(() => void reload(true), intervalMs);
      return () => clearInterval(id);
    }, [enabled, intervalMs, reload]),
  );

  return { data, status, error, reload: () => reload(), setData };
}
