import { AppState, AppStateStatus } from "react-native";
import { useCallback, useEffect, useRef } from "react";

import { APP_CONFIG, checkHealth } from "@/lib/config";
import { useConnectionStore } from "@/shared/store/connectionStore";

/**
 * Mounts once (app layout) and keeps the connection store honest:
 * - health check on mount and whenever the app returns to foreground
 * - periodic probe while online (~20s) and while offline (~5s)
 * - pauses probing while backgrounded
 */
export function useConnectionMonitor(enabled = true) {
  const { status, markReachable, markUnreachable, retry } =
    useConnectionStore();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef<AppStateStatus>("active");

  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const probe = useCallback(async () => {
    if (!enabled) return;
    clear();
    try {
      const health = await checkHealth();
      if (health.ok) markReachable();
      else markUnreachable(new Error(`Supabase health check failed (${health.status ?? "offline"})`));
    } catch (err) {
      markUnreachable(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (enabled && appStateRef.current === "active") {
        const delay =
          status === "offline"
            ? APP_CONFIG.healthCheckOfflineIntervalMs
            : APP_CONFIG.healthCheckIntervalMs;
        timerRef.current = setTimeout(() => void probe(), delay);
      }
    }
  }, [enabled, status, markReachable, markUnreachable, clear]);

  useEffect(() => {
    if (!enabled) {
      clear();
      return;
    }
    void probe();

    const sub = AppState.addEventListener("change", (next) => {
      const wasActive = appStateRef.current === "active";
      appStateRef.current = next;
      const becameActive = next === "active" && !wasActive;
      if (becameActive) {
        // Fresh health check as soon as the user comes back to the app.
        void probe();
      }
    });
    return () => {
      sub.remove();
      clear();
    };
  }, [enabled, probe, clear]);

  // When we recover online, kick off a retry so screens can re-fetch.
  useEffect(() => {
    if (status === "online") {
      void retry();
    }
  }, [status, retry]);

  return { status, retry, markReachable, markUnreachable };
}
