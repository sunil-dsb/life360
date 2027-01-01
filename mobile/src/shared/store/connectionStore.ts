import NetInfo from "@react-native-community/netinfo";
import { create } from "zustand";
import { checkHealth } from "@/lib/config";
import { formatUserFacingError } from "@/shared/utils/errorMessage";

export type ConnectionStatus = "online" | "offline";
export type OfflineReason = "no-internet" | "server-unreachable" | null;

interface ConnectionState {
  status: ConnectionStatus;
  reason: OfflineReason;
  /** Latest device connectivity snapshot from NetInfo. */
  isDeviceConnected: boolean;
  /** Time of the last successful HTTP response (marks the server as reachable). */
  lastOkAt: number | null;
  /** The most recent sanitized failure that flipped us offline. */
  lastError: { message: string; kind: string } | null;
  /** Increments on every offline -> online recovery so screens can re-fetch. */
  reconnectSeq: number;
  /** Manually trigger a connectivity check. */
  retry: () => Promise<void>;
  /** Update device network state immediately when NetInfo fires. */
  setDeviceConnected: (connected: boolean) => void;
  /** Call from UI layers when any request gets an HTTP response. */
  markReachable: () => void;
  /** Call when a transport/timeout failure happens. */
  markUnreachable: (err: Error, reason?: Exclude<OfflineReason, null>) => void;
}

function defaultOfflineMessage(reason: Exclude<OfflineReason, null>): string {
  return reason === "no-internet"
    ? "Check your Wi-Fi or mobile data."
    : "We'll reconnect automatically.";
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  status: "online",
  reason: null,
  isDeviceConnected: true,
  lastOkAt: null,
  lastError: null,
  reconnectSeq: 0,

  setDeviceConnected: (connected) => {
    if (!connected) {
      set({
        isDeviceConnected: false,
        status: "offline",
        reason: "no-internet",
        lastOkAt: null,
        lastError: {
          message: defaultOfflineMessage("no-internet"),
          kind: "NoInternet",
        },
      });
      return;
    }

    if (!get().isDeviceConnected) {
      set({ isDeviceConnected: true });
    }
  },

  markReachable: () => {
    const prev = get();
    if (prev.status === "online" && prev.isDeviceConnected && prev.reason === null) {
      return;
    }
    set({
      status: "online",
      reason: null,
      isDeviceConnected: true,
      lastOkAt: Date.now(),
      lastError: null,
      reconnectSeq: prev.status === "offline" ? prev.reconnectSeq + 1 : prev.reconnectSeq,
    });
  },

  markUnreachable: (err, explicitReason) => {
    const reason: Exclude<OfflineReason, null> =
      explicitReason ??
      (get().isDeviceConnected ? "server-unreachable" : "no-internet");
    const formatted = formatUserFacingError(
      err,
      defaultOfflineMessage(reason)
    );
    set({
      status: "offline",
      reason,
      lastError: {
        message:
          reason === "no-internet"
            ? defaultOfflineMessage("no-internet")
            : formatted.includes("You appear to be offline")
              ? defaultOfflineMessage("server-unreachable")
              : formatted,
        kind: err.name ?? "Error",
      },
      lastOkAt: null,
    });
  },

  retry: async () => {
    try {
      const net = await NetInfo.fetch();
      const connected =
        net.isConnected !== false && net.isInternetReachable !== false;
      if (!connected) {
        get().setDeviceConnected(false);
        return;
      }
      set({ isDeviceConnected: true });
      const health = await checkHealth();
      if (health.ok) {
        get().markReachable();
      } else {
        get().markUnreachable(
          new Error(health.devHint ?? "Server unreachable"),
          "server-unreachable"
        );
      }
    } catch (err) {
      const currentConnected = get().isDeviceConnected;
      get().markUnreachable(
        err instanceof Error ? err : new Error(String(err)),
        currentConnected ? "server-unreachable" : "no-internet"
      );
    }
  },
}));
