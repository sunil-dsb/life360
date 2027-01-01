import { create } from "zustand";

import {
  getBatteryPrompted,
  getNotificationsPrompted,
  getPermissionSetupDone,
  readAllPermissions,
  setBatteryPrompted,
  setNotificationsPrompted,
  setPermissionSetupDone,
  type PermissionState,
} from "../services/permissions";

type PermissionStore = {
  // Current permission states
  state: PermissionState | null;
  // Whether persisted setup flags have finished loading from storage
  hydrated: boolean;
  // Whether the first-run rationale flow has been shown at least once
  setupDone: boolean;
  // Whether notifications prompt has been shown
  notificationsPrompted: boolean;
  // Whether battery optimization prompt has been shown (Android)
  batteryPrompted: boolean;
  // Whether the reminder banner should be shown
  showReminder: boolean;
  // Actions
  setState: (state: PermissionState) => void;
  refresh: () => Promise<void>;
  markSetupDone: () => Promise<void>;
  markNotificationsPrompted: () => Promise<void>;
  markBatteryPrompted: () => Promise<void>;
  setShowReminder: (show: boolean) => void;
  missingCount: () => number;
  hasCriticalMissing: () => boolean;
};

export const usePermissionStore = create<PermissionStore>((set, get) => ({
  state: null,
  hydrated: false,
  setupDone: false,
  notificationsPrompted: false,
  batteryPrompted: false,
  showReminder: false,

  setState: (state) => set({ state }),

  refresh: async () => {
    const state = await readAllPermissions();
    set({ state });
  },

  markSetupDone: async () => {
    await setPermissionSetupDone();
    set({ setupDone: true });
  },

  markNotificationsPrompted: async () => {
    await setNotificationsPrompted();
    set({ notificationsPrompted: true });
  },

  markBatteryPrompted: async () => {
    await setBatteryPrompted();
    set({ batteryPrompted: true });
  },

  setShowReminder: (show) => set({ showReminder: show }),

  missingCount: () => {
    const s = get().state;
    if (!s) return 0;
    let count = 0;
    if (s.locationForeground !== "granted") count++;
    if (s.locationServicesEnabled === false) count++;
    if (
      s.locationForeground === "granted" &&
      s.locationBackground !== "granted"
    )
      count++;
    if (s.notifications !== "granted") count++;
    if (s.batteryOptimization === "not-exempt") count++;
    if (s.dndAccess === false) count++;
    return count;
  },

  hasCriticalMissing: () => {
    const s = get().state;
    if (!s) return false;
    return (
      s.locationForeground !== "granted" ||
      s.locationServicesEnabled === false ||
      (s.locationForeground === "granted" && s.locationBackground !== "granted")
    );
  },
}));

// Load persisted flags on module load.
void (async () => {
  const [setupDone, notificationsPrompted, batteryPrompted] =
    await Promise.all([
      getPermissionSetupDone(),
      getNotificationsPrompted(),
      getBatteryPrompted(),
    ]);
  usePermissionStore.setState({
    setupDone,
    notificationsPrompted,
    batteryPrompted,
    hydrated: true,
  });
})();
