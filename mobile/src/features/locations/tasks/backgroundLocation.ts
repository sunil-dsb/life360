import * as TaskManager from "expo-task-manager";
import * as Battery from "expo-battery";
import { AppState } from "react-native";

import {
  enqueueOfflinePoints,
  getLastCapturedLocation,
  getSharingPaused,
  setLastCapturedLocation,
} from "@/lib/db";
import { signOutUser } from "@/features/auth/services/auth";
import {
  isDeviceLoginSyncInProgress,
  syncCurrentDevice,
} from "@/features/settings/services/devices";
import { getCurrentUserId } from "@/lib/supabase";
import { flushPendingLocations, newPointId } from "../services/locationQueue";
import { BACKGROUND_LOCATION_TASK } from "./constants";
import { evaluateSampling } from "./sampling";
import { reportDeviceHealth } from "./health";
import type { LocationPoint } from "../types";

// Dedupe thresholds: don't re-post a point if it's essentially the same
// (< 3 m) as the last one we sent AND less than 60 seconds have passed.
// Moving → posts every ~30s. Standing still → one upload heartbeat per 3 min.
const COORD_TOLERANCE = 0.000027; // ~3 meters
const HEARTBEAT_MS = 3 * 60 * 1000;
let isTaskRunning = false;

function isDuplicatePoint(
  point: LocationPoint,
  last: { lat: number | null; lng: number | null; capturedAt: number | null } | null
): boolean {
  if (!last || last.lat == null || last.lng == null) return false;
  const latDiff = Math.abs(point.lat - last.lat);
  const lngDiff = Math.abs(point.lng - last.lng);
  const sameCoords = latDiff <= COORD_TOLERANCE && lngDiff <= COORD_TOLERANCE;
  const recent = last.capturedAt != null && Date.now() - last.capturedAt < HEARTBEAT_MS;
  return sameCoords && recent;
}

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error("Background location task error:", error);
    return;
  }
  if (!data) return;

  const { locations } = data as any;
  if (!Array.isArray(locations) || locations.length === 0) return;
  // While the app is active the MapScreen watcher owns history writes with
  // its foreground cadence. Skip the OS background stream so both paths do
  // not enqueue duplicate points.
  if (AppState.currentState === "active") return;
  if (isTaskRunning) return;
  isTaskRunning = true;
  let lastError: string | null = null;

  try {
    const userId = await getCurrentUserId();
    if (!userId) return;

    // If another phone remotely revoked this session while the app was closed,
    // stop background tracking and clear local state immediately on wake-up.
    // Network failures return { revoked: false } so offline phones keep queuing.
    if (!isDeviceLoginSyncInProgress()) {
      const dev = await syncCurrentDevice({ isLogin: false }).catch(() => ({
        revoked: false,
      }));
      if (dev.revoked) {
        await signOutUser().catch(() => undefined);
        return;
      }
    }

    // User paused sharing , record nothing while paused.
    const paused = await getSharingPaused().catch(() => false);
    if (paused) {
      await reportDeviceHealth({ appState: "background" });
      return;
    }

    let newestPoint: LocationPoint | null = null;
    let sent = 0;
    let dropped = 0;

    let batteryLevel: number | null = null;
    let isCharging = false;
    try {
      const level = await Battery.getBatteryLevelAsync();
      const batteryState = await Battery.getBatteryStateAsync();
      batteryLevel = level >= 0 ? Math.round(level * 100) : null;
      isCharging =
        batteryState === Battery.BatteryState.CHARGING ||
        batteryState === Battery.BatteryState.FULL;
    } catch {
      // Battery is optional; keep tracking location.
    }

    const lastCaptured = await getLastCapturedLocation();

    const allPoints: (LocationPoint & { pointId: string })[] = [];
    const batch: (LocationPoint & { pointId: string })[] = [];
    for (const loc of locations) {
      if (!loc?.coords) continue;
      if (
        !Number.isFinite(loc.coords.latitude) ||
        !Number.isFinite(loc.coords.longitude)
      ) {
        continue;
      }
      const point = {
        pointId: newPointId(),
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        batteryLevel,
        isCharging,
        accuracy: loc.coords.accuracy ?? null,
        speed: loc.coords.speed ?? null,
        recordedAt: new Date(loc.timestamp ?? Date.now()).toISOString(),
      };
      allPoints.push(point);

      if (isDuplicatePoint(point, lastCaptured)) continue;
      batch.push(point);
      newestPoint = point;
    }

    // Adaptive sampling is evaluated on every fix (including deduped
    // stationary fixes) so the desired mode is persisted. The OS profile is
    // reconciled when the app is foregrounded, because Android rejects
    // starting the location foreground service from the background.
    const { mode } = await evaluateSampling(allPoints);

    // Durable-first: write points locally before touching the network. The
    // same queue is used for retry, so a crash/failure cannot lose data.
    if (batch.length > 0) {
      const enqueueResult = await enqueueOfflinePoints(userId, batch);
      dropped = enqueueResult.dropped;
      // Dedupe against the last *captured* fix, not the last successful send:
      // an offline stationary phone would otherwise enqueue an identical point
      // on every fix and fill the 200-point cap with duplicates.
      if (newestPoint) {
        await setLastCapturedLocation(newestPoint.lat, newestPoint.lng, Date.now()).catch(
          () => undefined
        );
      }
    }

    let flush = await flushPendingLocations(userId);
    // Drain up to two chunks (200 points) per wake so a reconnect after a long
    // offline period clears the capped queue in one task if the network holds.
    if (flush.sent > 0 && flush.remaining > 0) {
      const more = await flushPendingLocations(userId);
      flush = {
        ...more,
        sent: flush.sent + more.sent,
        deadLettered: flush.deadLettered + more.deadLettered,
        lastError: more.lastError ?? flush.lastError,
        attempted: flush.attempted || more.attempted,
      };
    }
    sent = flush.sent;
    lastError = flush.lastError;

    await reportDeviceHealth({
      appState: "background",
      samplingMode: mode,
      foregroundServiceRunning: true,
      lastLocationAt: newestPoint?.recordedAt ?? null,
      lastUploadAt: flush.attempted ? new Date().toISOString() : null,
      lastSuccessAt: sent > 0 ? new Date().toISOString() : null,
      lastError: lastError ?? (dropped > 0 ? `dropped_${dropped}_points` : null),
    });
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error("Background location task failed:", err);
    await reportDeviceHealth({
      appState: "background",
      lastError,
    }).catch(() => undefined);
  } finally {
    isTaskRunning = false;
  }
});
