import { create } from "zustand";
import { DeviceIdentity } from "../types";

import { getDeviceId, getDisplayName } from "@/lib/db";

interface AuthState {
  deviceId: string | null;
  displayName: string | null;
  status: "idle" | "loading" | "ready";
  isAuthenticated: boolean;
  mapReady: boolean;
  setDeviceIdentity: (identity: DeviceIdentity) => void;
  clearAuth: () => void;
  bootstrap: () => Promise<void>;
  markMapReady: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  deviceId: null,
  displayName: null,
  status: "idle",
  isAuthenticated: false,
  mapReady: false,
  setDeviceIdentity: (identity) =>
    set({
      deviceId: identity.deviceId,
      displayName: identity.displayName,
      isAuthenticated: true,
    }),
  clearAuth: () =>
    set({
      deviceId: null,
      displayName: null,
      status: "idle",
      isAuthenticated: false,
      mapReady: false,
    }),
  bootstrap: async () => {
    const [deviceId, displayName] = await Promise.all([
      getDeviceId(),
      getDisplayName(),
    ]);
    set({
      deviceId,
      displayName,
      status: "ready",
      isAuthenticated: !!deviceId && !!displayName,
    });
  },
  markMapReady: () => set({ mapReady: true }),
}));
