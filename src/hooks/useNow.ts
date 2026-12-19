import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Current timestamp that refreshes on an interval and whenever the app returns to foreground. */
export function useNow(intervalMs: number = 30000): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, intervalMs);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [intervalMs]);

  return now;
}
