import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { AppState, type AppStateStatus } from "react-native";
import { useEffect } from "react";

import { APP_CONFIG, checkHealth } from "@/lib/config";
import { useConnectionStore } from "@/shared/store/connectionStore";

/** Consecutive failed server probes required while NetInfo says connected. */
const FAILURES_BEFORE_OFFLINE = 2;

function isStateConnected(state: NetInfoState): boolean {
  // Treat null (still determining reachability) as connected so we never
  // false-flash offline on cold launch.
  return state.isConnected !== false && state.isInternetReachable !== false;
}

/**
 * Mounts once in the root layout and keeps the connection store accurate:
 * - Instant offline/online flips from NetInfo (no polling delay when Wi-Fi or
 *   mobile data turns off/on).
 * - Lightweight Supabase health probe when the device reports connectivity,
 *   on mount, on foreground resume, and periodically while active.
 * - Stops probing while offline with no device internet or when backgrounded.
 */
export function useConnectionMonitor(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let consecutiveFailures = 0;
    let deviceConnected = true;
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
      if (disposed || appState !== "active" || !deviceConnected) return;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void probe();
      }, delay);
    }

    async function probe(immediateOnFailure = false) {
      if (disposed || inFlight || appState !== "active" || !deviceConnected) {
        return;
      }
      clearTimer();
      inFlight = true;
      let failed = false;
      try {
        const health = await checkHealth();
        if (disposed || appState !== "active" || !deviceConnected) return;
        if (health.ok) {
          consecutiveFailures = 0;
          useConnectionStore.getState().markReachable();
        } else {
          failed = true;
          consecutiveFailures += 1;
          const message = health.devHint ?? "Server unreachable";
          if (__DEV__ && consecutiveFailures === 1) {
            console.warn(
              "Health probe failed; retrying before showing offline banner:",
              message
            );
          }
          if (
            immediateOnFailure ||
            consecutiveFailures >= FAILURES_BEFORE_OFFLINE
          ) {
            useConnectionStore
              .getState()
              .markUnreachable(new Error(message), "server-unreachable");
          }
        }
      } catch (err) {
        if (disposed || appState !== "active" || !deviceConnected) return;
        failed = true;
        consecutiveFailures += 1;
        if (
          immediateOnFailure ||
          consecutiveFailures >= FAILURES_BEFORE_OFFLINE
        ) {
          useConnectionStore
            .getState()
            .markUnreachable(
              err instanceof Error ? err : new Error(String(err)),
              "server-unreachable"
            );
        }
      } finally {
        inFlight = false;
        if (!disposed && deviceConnected && appState === "active") {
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

    function applyNetInfo(state: NetInfoState) {
      if (disposed) return;
      const connected = isStateConnected(state);
      const wasConnected = deviceConnected;
      deviceConnected = connected;

      if (!connected) {
        consecutiveFailures = 0;
        clearTimer();
        useConnectionStore.getState().setDeviceConnected(false);
        return;
      }

      useConnectionStore.getState().setDeviceConnected(true);
      if (!wasConnected || useConnectionStore.getState().status === "offline") {
        consecutiveFailures = 0;
        if (appState === "active") {
          void probe(true);
        }
      }
    }

    const netInfoSub = NetInfo.addEventListener(applyNetInfo);

    const appStateSub = AppState.addEventListener("change", (next) => {
      const wasActive = appState === "active";
      appState = next;
      if (next === "active") {
        if (!wasActive) {
          void NetInfo.fetch().then((state) => {
            applyNetInfo(state);
            if (deviceConnected) void probe();
          });
        }
      } else {
        clearTimer();
      }
    });

    void NetInfo.fetch().then((state) => {
      applyNetInfo(state);
      if (deviceConnected) void probe();
    });

    return () => {
      disposed = true;
      netInfoSub();
      appStateSub.remove();
      clearTimer();
    };
  }, [enabled]);
}
