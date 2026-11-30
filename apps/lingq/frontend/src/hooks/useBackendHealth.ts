import { useEffect, useState } from 'react';

export type ConnectionState = 'online' | 'offline' | 'reconnected';

/**
 * Lightweight heartbeat against the gateway `/health` endpoint (a quiet route).
 * Polls every 15s while healthy, every 3s while disconnected, and pauses when
 * the tab is hidden.
 */
export function useBackendHealth(): ConnectionState {
  const [state, setState] = useState<ConnectionState>('online');

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let recoverTimer: ReturnType<typeof setTimeout> | null = null;
    let wasOffline = false;

    async function probe() {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) {
        schedule(15_000);
        return;
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch('/health', { cache: 'no-store', signal: controller.signal });
        if (!active) return;
        if (res.ok) {
          if (wasOffline) {
            wasOffline = false;
            setState('reconnected');
            if (recoverTimer) clearTimeout(recoverTimer);
            recoverTimer = setTimeout(() => {
              if (active) setState('online');
            }, 3500);
          } else {
            setState('online');
          }
          schedule(15_000);
        } else {
          wasOffline = true;
          setState('offline');
          schedule(3_000);
        }
      } catch {
        if (!active) return;
        wasOffline = true;
        setState('offline');
        schedule(3_000);
      } finally {
        clearTimeout(timeout);
      }
    }

    function schedule(delayMs: number) {
      if (!active) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void probe(), delayMs);
    }

    function handleOnline() {
      void probe();
    }
    function handleOffline() {
      wasOffline = true;
      setState('offline');
      schedule(3_000);
    }
    function handleVisibility() {
      if (!document.hidden) void probe();
    }

    schedule(5_000);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      if (recoverTimer) clearTimeout(recoverTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return state;
}
