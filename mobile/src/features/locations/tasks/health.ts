import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import {
  getDroppedPointsCount,
  getLocalValue,
  getOfflineQueueCount,
  getOrCreateDeviceKey,
  getSharingPaused,
  setLocalValue,
} from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import { BACKGROUND_LOCATION_TASK, type SamplingMode } from "./constants";
import { getSamplingState } from "./sampling";

const PENDING_HEALTH_KEY = "pendingDeviceHealth";
// (PENDING_HEALTH_KEY is cleared with the other session keys on sign-out.)

export type HealthTrackingState =
  | "running"
  | "paused"
  | "permission_denied"
  | "service_stopped"
  | "unknown";

export interface HealthOverrides {
  appState?: string;
  trackingState?: HealthTrackingState;
  samplingMode?: SamplingMode;
  foregroundServiceRunning?: boolean;
  lastLocationAt?: string | null;
  lastUploadAt?: string | null;
  lastSuccessAt?: string | null;
  lastError?: string | null;
}

async function buildPayload(overrides: HealthOverrides): Promise<Record<string, unknown> | null> {
  const userId = await getCurrentUserId();
  if (!userId) return null;

  const [paused, bg, notifications, running, deviceId, queueDepth, dropped, sampling] =
    await Promise.all([
      getSharingPaused().catch(() => false),
      Location.getBackgroundPermissionsAsync().catch(() => null),
      Notifications.getPermissionsAsync().catch(() => null),
      Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => false),
      getOrCreateDeviceKey().catch(() => null),
      getOfflineQueueCount(userId).catch(() => 0),
      getDroppedPointsCount().catch(() => 0),
      getSamplingState(),
    ]);

  const backgroundPermission = bg?.status === "granted";
  const notificationsPermission = notifications?.granted ?? false;

  let trackingState: HealthTrackingState = overrides.trackingState ?? "unknown";
  if (!overrides.trackingState) {
    if (paused) trackingState = "paused";
    else if (!backgroundPermission) trackingState = "permission_denied";
    else if (!running) trackingState = "service_stopped";
    else trackingState = "running";
  }

  return {
    deviceId,
    platform: Platform.OS,
    appState: overrides.appState ?? "background",
    trackingState,
    samplingMode: overrides.samplingMode ?? sampling.mode,
    foregroundServiceRunning: overrides.foregroundServiceRunning ?? running,
    backgroundPermission,
    notificationsPermission,
    queueDepth,
    droppedCount: dropped,
    lastLocationAt: overrides.lastLocationAt ?? null,
    lastUploadAt: overrides.lastUploadAt ?? null,
    lastSuccessAt: overrides.lastSuccessAt ?? null,
    lastError: overrides.lastError ?? null,
  };
}

/**
 * Best-effort background health report. Never throws; a failed report is kept
 * locally as the latest pending payload and retried on the next report call.
 */
export async function reportDeviceHealth(overrides: HealthOverrides = {}): Promise<void> {
  try {
    const payload = await buildPayload(overrides);
    if (!payload) return;

    const { error } = await supabase.rpc("report_device_health", { p_health: payload });
    if (error) {
      await setLocalValue(PENDING_HEALTH_KEY, JSON.stringify(payload)).catch(() => undefined);
      console.warn("Device health report failed:", error.message);
      return;
    }
    await setLocalValue(PENDING_HEALTH_KEY, null).catch(() => undefined);
  } catch (e) {
    console.warn("Device health report unavailable:", e instanceof Error ? e.message : e);
  }
}

/** Retry the latest pending health report (called on launch/foreground). */
export async function flushPendingHealth(): Promise<void> {
  try {
    const raw = await getLocalValue(PENDING_HEALTH_KEY);
    if (!raw) return;
    const payload = JSON.parse(raw) as Record<string, unknown>;
    const { error } = await supabase.rpc("report_device_health", { p_health: payload });
    if (!error) await setLocalValue(PENDING_HEALTH_KEY, null);
  } catch {
    // Keep pending for next foreground/task run.
  }
}
