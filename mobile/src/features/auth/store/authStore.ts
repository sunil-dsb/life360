import { create } from "zustand";
import { DeviceIdentity } from "../types";

interface AuthState {
  deviceId: string | null;
  displayName: string | null;
  isAuthenticated: boolean;
  setDeviceIdentity: (identity: DeviceIdentity) => void;
  clearAuth: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  deviceId: null,
  displayName: null,
  isAuthenticated: false,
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
      isAuthenticated: false,
    }),
}));
