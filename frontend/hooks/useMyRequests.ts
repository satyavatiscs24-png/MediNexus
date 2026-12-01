import { useCallback, useEffect, useState } from 'react';
import { EmergencyError, listMyRequests, type EmergencyRequest } from '@/services/emergency';

export type ListStatus = 'loading' | 'ready' | 'error';

/** The signed-in person's emergency requests, newest first. */
export function useMyRequests() {
  const [items, setItems] = useState<EmergencyRequest[]>([]);
  const [status, setStatus] = useState<ListStatus>('loading');
  const [error, setError] = useState<EmergencyError | null>(null);

  const reload = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      setItems(await listMyRequests());
      setStatus('ready');
    } catch (e) {
      setError(e instanceof EmergencyError ? e : new EmergencyError('unknown', 'Something went wrong. Please try again.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { items, status, error, reload };
}
