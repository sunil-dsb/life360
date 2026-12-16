import { create } from "zustand";
import { checkHealth } from "@/lib/config";

export type ConnectionStatus = "online" | "offline";

interface ConnectionState {
  status: ConnectionStatus;
  /** Time of the last successful HTTP response (marks the server as reachable). */
  lastOkAt: number | null;
  /** The most recent failure that flipped us offline. */
  lastError: { message: string; kind: string } | null;
  /** Manually trigger a health check and retry pending actions. */
  retry: () => Promise<void>;
  /** Call from UI layers when any request gets an HTTP response. */
  markReachable: () => void;
  /** Call when a transport/timeout failure happens. */
  markUnreachable: (err: Error) => void;
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  status: "online",
  lastOkAt: null,
  lastError: null,

  markReachable: () => {
    const prev = get().status;
    set({ status: "online", lastOkAt: Date.now(), lastError: null });
    if (prev === "offline") {
      // Server came back , surfaces can re-fetch on the status change.
      void get().retry();
    }
  },

  markUnreachable: (err) => {
    set({
      status: "offline",
      lastError: {
        message: err.message,
        kind: err.name ?? "Error",
      },
      lastOkAt: null,
    });
  },

  retry: async () => {
    try {
      const health = await checkHealth();
      if (health.ok) get().markReachable();
      else get().markUnreachable(new Error(`Supabase health check failed (${health.status ?? "offline"})`));
    } catch (err) {
      get().markUnreachable(err instanceof Error ? err : new Error(String(err)));
    }
  },
}));
