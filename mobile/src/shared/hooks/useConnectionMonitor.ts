import { AppState, type AppStateStatus } from "react-native";
import { useEffect } from "react";

import { APP_CONFIG, checkHealth } from "@/lib/config";
import { useConnectionStore } from "@/shared/store/connectionStore";

/** Consecutive failed probes required before flipping the app offline. */
const FAILURES_BEFORE_OFFLINE = 2;

/**
 * Mounts once (app layout) and keeps the connection store honest:
 * - health check on mount and whenever the app returns to foreground
 * - periodic probe while online (~20s) and while offline (~5s)
 * - pauses probing while backgrounded
 *
 * A single failed probe is treated as a transient hiccup: it is retried after
 * the short offline interval without flipping the store offline, so the
 * ConnectionBanner only appears for sustained outages and never flashes.
 */
export function useConnectionMonitor(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let consecutiveFailures = 0;
    let appState: AppStateStatus =
      AppState.currentState === "background" ||
      AppState.currentState === "inactive"
        ? AppState.currentState
        : "active";

    function clearTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function schedule(delay: number) {
      if (disposed || appState !== "active") return;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void probe();
      }, delay);
    }

    async function probe() {
      if (disposed || inFlight || appState !== "active") {
        return;
      }
      clearTimer();
      inFlight = true;
      let failed = false;
      try {
        const health = await checkHealth();
        if (disposed || appState !== "active") return;
        if (health.ok) {
          consecutiveFailures = 0;
          useConnectionStore.getState().markReachable();
        } else {
          failed = true;
          consecutiveFailures += 1;
          const message =
            health.devHint ??
            `Supabase health check failed (${health.status ?? "offline"})`;
          if (__DEV__ && consecutiveFailures === 1) {
            console.warn(
              "Health probe failed; retrying before showing offline banner:",
              message
            );
          }
          if (consecutiveFailures >= FAILURES_BEFORE_OFFLINE) {
            useConnectionStore.getState().markUnreachable(new Error(message));
          }
        }
      } catch (err) {
        if (disposed || appState !== "active") return;
        failed = true;
        consecutiveFailures += 1;
        if (__DEV__ && consecutiveFailures === 1) {
          console.warn(
            "Health probe failed; retrying before showing offline banner:",
            err instanceof Error ? err.message : String(err)
          );
        }
        if (consecutiveFailures >= FAILURES_BEFORE_OFFLINE) {
          useConnectionStore
            .getState()
            .markUnreachable(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        inFlight = false;
        if (!disposed) {
          const offline =
            failed || useConnectionStore.getState().status === "offline";
          schedule(
            offline
              ? APP_CONFIG.healthCheckOfflineIntervalMs
              : APP_CONFIG.healthCheckIntervalMs
          );
        }
      }
    }

    const sub = AppState.addEventListener("change", (next) => {
      const wasActive = appState === "active";
      appState = next;
      if (next === "active") {
        if (!wasActive) void probe();
      } else {
        clearTimer();
      }
    });

    void probe();

    return () => {
      disposed = true;
      sub.remove();
      clearTimer();
    };
  }, [enabled]);
}
