import * as Location from "expo-location";
import { AppState } from "react-native";

import {
  clearOfflineQueueForUser,
  getLocationConfigVersion,
  setLocationConfigVersion,
  setSharingPaused,
} from "@/lib/db";
import { syncServerSharingEnabled } from "@/features/settings/services/profileSync";
import {
  BACKGROUND_LOCATION_TASK,
  samplingProfile,
  type SamplingMode,
} from "../tasks/constants";
import {
  getAppliedSamplingMode,
  getSamplingState,
  setAppliedSamplingMode,
} from "../tasks/sampling";
import { reportDeviceHealth } from "../tasks/health";

export { BACKGROUND_LOCATION_TASK };

// Keep the background task re-registering after cadence/profile changes.
const LOCATION_CONFIG_VERSION = 3;

function isBackgroundStartError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return /cannot be started when the application is in the background/i.test(message);
}

/** Start / restart the background task with a specific sampling profile. */
export async function applySamplingProfile(mode: SamplingMode): Promise<boolean> {
  // Android rejects starting the location foreground service from the
  // background. Leave the desired mode persisted and reconcile on the next
  // foreground resume instead of failing loudly.
  if (AppState.currentState !== "active") return false;

  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== "granted") return false;

    // Calling start on an already-registered task updates its options without
    // unregistering it. Do not stop first: if the restart is rejected, the
    // existing tracking task must remain registered.
    try {
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, samplingProfile(mode));
    } catch (startError) {
      if (isBackgroundStartError(startError)) return false;
      // Never leave tracking stopped because a profile switch was rejected:
      // restore the opposite profile and report failure.
      const fallback = mode === "moving" ? "stationary" : "moving";
      await Location.startLocationUpdatesAsync(
        BACKGROUND_LOCATION_TASK,
        samplingProfile(fallback)
      )
        .then(() => setAppliedSamplingMode(fallback))
        .catch(() => undefined);
      throw startError;
    }
    await setAppliedSamplingMode(mode);
    await setLocationConfigVersion(LOCATION_CONFIG_VERSION);
    return true;
  } catch (e) {
    if (isBackgroundStartError(e)) return false;
    console.warn("Background sampling profile unavailable:", e);
    return false;
  }
}

let startSharingInFlight: Promise<void> | null = null;

/**
 * Start the background location task if background permission is granted.
 * Safe to call repeatedly — no-ops when already running with current config.
 */
export function startBackgroundSharing(): Promise<void> {
  if (startSharingInFlight) return startSharingInFlight;
  startSharingInFlight = startBackgroundSharingInternal().finally(() => {
    startSharingInFlight = null;
  });
  return startSharingInFlight;
}

async function startBackgroundSharingInternal(): Promise<void> {
  if (AppState.currentState !== "active") return;
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== "granted") return;

    const already = await Location.hasStartedLocationUpdatesAsync(
      BACKGROUND_LOCATION_TASK
    ).catch(() => false);
    const savedVersion = await getLocationConfigVersion();
    const { mode } = await getSamplingState();
    const appliedMode = await getAppliedSamplingMode();
    // If the process died between evaluating a mode and applying the OS
    // profile, `already` is true but the running profile is stale. Re-apply.
    const needsStart =
      !already || savedVersion !== LOCATION_CONFIG_VERSION || appliedMode !== mode;
    if (!needsStart) return;

    await applySamplingProfile(mode);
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
  void syncServerSharingEnabled(!paused).catch(() => undefined);
  if (paused) {
    if (userId) {
      await clearOfflineQueueForUser(userId).catch(() => undefined);
    }
    await stopBackgroundSharing();
    // Best-effort: the server also sees profiles.sharing_enabled, but this
    // makes the stopped reason explicit immediately.
    await reportDeviceHealth({ appState: "active", lastError: null }).catch(
      () => undefined
    );
  } else {
    await startBackgroundSharing();
    await reportDeviceHealth({ appState: "active" }).catch(() => undefined);
  }
}
