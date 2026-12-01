import { useCallback, useEffect, useState } from 'react';
import { formatCountdown } from '@/utils/mask';

/** Counts down once per second. Used for "Resend code in 00:42". */
export function useCountdown(initialSeconds: number) {
  const [seconds, setSeconds] = useState(initialSeconds);

  useEffect(() => {
    if (seconds <= 0) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const reset = useCallback(() => setSeconds(initialSeconds), [initialSeconds]);

  return { seconds, label: formatCountdown(seconds), done: seconds <= 0, reset };
}
