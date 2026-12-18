import * as Location from "expo-location";

import { APP_CONFIG } from "@/lib/config";
import {
  clearOfflineQueueForUser,
  getLocationConfigVersion,
  setLocationConfigVersion,
  setSharingPaused,
} from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";

async function syncServerSharingState(enabled: boolean): Promise<void> {
  const userId = await getCurrentUserId();
  if (!userId) return;
  await supabase
    .from("profiles")
    .update({ sharing_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("id", userId);
}

export const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const LOCATION_CONFIG_VERSION = 2; // bumped so the running task re-registers

/**
 * Start the background location task if background permission is granted.
 * Safe to call repeatedly , no-ops when already running with current config.
 */
export async function startBackgroundSharing(): Promise<void> {
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== "granted") return;

    const already = await Location.hasStartedLocationUpdatesAsync(
      BACKGROUND_LOCATION_TASK
    ).catch(() => false);
    const savedVersion = await getLocationConfigVersion();
    const needsStart = !already || savedVersion !== LOCATION_CONFIG_VERSION;
    if (!needsStart) return;

    // Stop any stale registration so new intervals take effect.
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      distanceInterval: APP_CONFIG.backgroundLocationDistanceInterval,
      timeInterval: APP_CONFIG.backgroundLocationTimeInterval,
      foregroundService: {
        notificationTitle: "SafeCordon Location Tracking",
        notificationBody: "Sharing your location with your Circle",
        notificationColor: "#007AFF",
      },
    });
    await setLocationConfigVersion(LOCATION_CONFIG_VERSION);
  } catch (e) {
    console.warn("Background location start unavailable:", e);
  }
}

/** Stop the background location task (GPS + foreground notification off). */
export async function stopBackgroundSharing(): Promise<void> {
  await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
}

/**
 * Apply the user's pause-sharing choice:
 * - paused: drop this user's queued points, stop the background task
 * - resumed: restart the background task (if permission granted)
 */
export async function applySharingPaused(
  paused: boolean,
  userId?: string | null
): Promise<void> {
  await setSharingPaused(paused);
  void syncServerSharingState(!paused).catch(() => undefined);
  if (paused) {
    if (userId) {
      await clearOfflineQueueForUser(userId).catch(() => undefined);
    }
    await stopBackgroundSharing();
  } else {
    await startBackgroundSharing();
  }
}
