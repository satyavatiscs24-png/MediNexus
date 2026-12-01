import { useCallback, useEffect, useRef, useState } from 'react';
import { getDriverFix, getPermissionState, LocationError } from '@/services/location';
import { updateLocation } from '@/services/driver';
import { mapOpsError } from '@/services/opsErrors';
import { demoPosition, type DriverLocationSource } from '@/utils/trip';

export type SharingMode = 'off' | 'gps' | 'demo';
export type SharingProblem = 'denied' | 'blocked' | 'services_off' | 'timeout' | 'unavailable' | 'network' | 'other';

export interface Problem {
  kind: SharingProblem;
  message: string;
}

/**
 * Shares the driver's position with the database so authorised people (the citizen, dispatcher) can see it.
 *  - 'gps'  : a real phone GPS fix, foreground only, sent now and then every `intervalMs` while `active`.
 *  - 'demo' : a LABELLED demonstration position (location_source = 'demo'). It is never shown as real tracking.
 * Permission denied, location services off, timeouts and connection failures each produce a specific message
 * and never fall back silently to fake coordinates.
 */
export function useLocationSharing(active: boolean, intervalMs = 20000) {
  const [mode, setMode] = useState<SharingMode>('off');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<'gps' | 'demo' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [lastSent, setLastSent] = useState<{ source: DriverLocationSource; at: number } | null>(null);
  const step = useRef(0);
  const last = useRef<{ latitude: number; longitude: number } | undefined>(undefined);

  const send = useCallback(async (m: 'gps' | 'demo') => {
    setBusy(true);
    try {
      let pos: { latitude: number; longitude: number };
      if (m === 'gps') {
        pos = await getDriverFix();
      } else {
        step.current += 1;
        pos = demoPosition(step.current, last.current);
        last.current = pos;
      }
      await updateLocation(pos.latitude, pos.longitude, m);
      setLastSent({ source: m, at: Date.now() });
      setProblem(null);
      return true;
    } catch (e) {
      if (e instanceof LocationError) {
        if (e.code === 'permission_denied') {
          const state = await getPermissionState().catch(() => 'denied' as const);
          setProblem({
            kind: state === 'blocked' ? 'blocked' : 'denied',
            message: state === 'blocked'
              ? 'Location permission is blocked. Turn it on in your phone settings to share your real position.'
              : 'Location permission was not granted, so your real position cannot be shared.',
          });
        } else if (e.code === 'services_off') setProblem({ kind: 'services_off', message: 'Location services (GPS) are turned off on this phone. Turn them on and try again.' });
        else if (e.code === 'timeout') setProblem({ kind: 'timeout', message: 'The phone could not get a GPS fix in time. Move to an open area and try again.' });
        else setProblem({ kind: 'unavailable', message: 'The location could not be read on this phone.' });
      } else {
        const m2 = mapOpsError(e);
        setProblem({ kind: m2.code === 'network' ? 'network' : 'other', message: m2.message });
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const start = useCallback(async (m: 'gps' | 'demo') => {
    setPending(m);
    const ok = await send(m);
    setPending(null);
    setMode(ok ? m : 'off');
    return ok;
  }, [send]);

  const stop = useCallback(() => {
    setMode('off');
    setProblem(null);
  }, []);

  useEffect(() => {
    if (!active || mode === 'off') return undefined;
    const id = setInterval(() => {
      void send(mode);
    }, intervalMs);
    return () => clearInterval(id);
  }, [active, mode, intervalMs, send]);

  return { mode, busy, pending, problem, lastSent, start, stop, sendNow: send };
}
