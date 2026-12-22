import { router } from "expo-router";

import {
  isDeviceLoginSyncInProgress,
  syncCurrentDevice,
} from "@/features/settings/services/devices";
import { showDialog } from "@/shared/components";
import { useAuthStore } from "../store/authStore";
import { signOutUser } from "./auth";

let remoteSignOutInFlight: Promise<boolean> | null = null;

/**
 * Signs this device out once when another session remotely revokes it.
 * Serialized so simultaneous Realtime, focus, and foreground checks do not
 * race or show duplicate dialogs.
 */
export async function handleRemoteDeviceRevoked(options?: {
  notifyUser?: boolean;
  navigateToRoot?: boolean;
}): Promise<boolean> {
  if (isDeviceLoginSyncInProgress()) return false;
  if (remoteSignOutInFlight) return remoteSignOutInFlight;

  remoteSignOutInFlight = (async () => {
    const wasAuthenticated = useAuthStore.getState().isAuthenticated;
    await signOutUser();
    useAuthStore.getState().clearAuth();

    if (options?.navigateToRoot !== false) {
      try {
        router.replace("/");
      } catch {
        // Router may not be mounted yet during early boot.
      }
    }

    if (options?.notifyUser && wasAuthenticated) {
      showDialog({
        tone: "danger",
        icon: "log-out-outline",
        title: "Signed out",
        message: "This device was signed out from another session.",
        confirmLabel: "OK",
      });
    }
    return true;
  })().finally(() => {
    remoteSignOutInFlight = null;
  });

  return remoteSignOutInFlight;
}

/** Checks whether the current device session was revoked and signs out if so. */
export async function verifyActiveDeviceSession(options?: {
  notifyUser?: boolean;
  navigateToRoot?: boolean;
}): Promise<boolean> {
  if (isDeviceLoginSyncInProgress()) return false;
  const dev = await syncCurrentDevice({ isLogin: false });
  if (!dev.revoked) return false;
  return handleRemoteDeviceRevoked(options);
}
