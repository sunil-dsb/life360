import * as TaskManager from "expo-task-manager";
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import { AppState } from "react-native";

import {
  enqueueOfflinePoints,
  getBatterySharingPaused,
  getCircleId,
  getSharingPaused,
  getSpeedSharingPaused,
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
import { processLocationFixForGeofence } from "../services/localGeofence";
import { flushPlaceEvents } from "../services/placeEventQueue";
import { postLocationBlockedNotification } from "@/features/permissions/services/permissions";
import type { LocationPoint } from "../types";

let isTaskRunning = false;

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error("Background location task error:", error);
    // Device location switched off while backgrounded can surface only as a
    // task error (or silence). If services are actually off, raise the same
    // sticky shade notification the foreground modal uses.
    try {
      const status = await Location.getProviderStatusAsync();
      if (
        status.locationServicesEnabled === false ||
        status.networkAvailable === false
      ) {
        await postLocationBlockedNotification("services");
      }
    } catch {
      // Non-fatal; the native provider receiver is the other path.
    }
    return;
  }
  if (!data) return;

  const { locations } = data as any;
  if (!Array.isArray(locations) || locations.length === 0) return;
  // While the app is active the MapScreen watcher owns local buffering,
  // geofence detection and uploads with its foreground cadence. Skip the OS
  // background stream so both paths do not enqueue duplicate points.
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

    // User paused sharing, record nothing while paused.
    const paused = await getSharingPaused().catch(() => false);
    if (paused) {
      await reportDeviceHealth({ appState: "background" });
      return;
    }

    let dropped = 0;
    let eventLastError: string | null = null;

    const [batteryPaused, speedPaused] = await Promise.all([
      getBatterySharingPaused().catch(() => false),
      getSpeedSharingPaused().catch(() => false),
    ]);

    let batteryLevel: number | null = null;
    let isCharging = false;
    if (!batteryPaused) {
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
    }

    const allPoints: (LocationPoint & { pointId: string })[] = [];
    for (const loc of locations) {
      if (!loc?.coords) continue;
      if (
        !Number.isFinite(loc.coords.latitude) ||
        !Number.isFinite(loc.coords.longitude)
      ) {
        continue;
      }
      const timestamp = Number.isFinite(loc.timestamp) ? loc.timestamp : Date.now();
      allPoints.push({
        pointId: newPointId(),
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        batteryLevel,
        isCharging,
        accuracy: loc.coords.accuracy ?? null,
        speed: loc.coords.speed ?? null,
        recordedAt: new Date(timestamp).toISOString(),
      });
    }
    allPoints.sort(
      (a, b) => Date.parse(a.recordedAt ?? "") - Date.parse(b.recordedAt ?? "")
    );

    const circleId = await getCircleId().catch(() => null);

    // Every received fix goes into the local 3s buffer and through phone-side
    // arrival/left detection; only the newest point is uploaded below.
    for (const point of allPoints) {
      try {
        await processLocationFixForGeofence(userId, circleId, point);
      } catch (e) {
        console.warn(
          "Local geofence processing failed:",
          e instanceof Error ? e.message : e
        );
      }
    }

    // Send confirmed arrival/left events immediately. Start the request now
    // but let it run in parallel with the location upload below, then await it
    // before the task exits so a success is not cut short by the OS.
    const eventFlushPromise = flushPlaceEvents(userId).then(
      (result) => result.lastError,
      (e) => (e instanceof Error ? e.message : String(e))
    );

    // Adaptive sampling is evaluated on every fix so the desired mode is
    // persisted. The OS profile is reconciled when the app is foregrounded,
    // because Android rejects starting the location foreground service from
    // the background.
    const { mode } = await evaluateSampling(allPoints);

    const newestPoint = allPoints.length > 0 ? allPoints[allPoints.length - 1] : null;

    // Durable-first: write the latest point before touching the network. One
    // upload = one stored point, every 30s moving / 60s stationary.
    // Raw speed was already used locally by evaluateSampling above; strip it
    // from the uploaded payload when speed sharing is paused.
    if (newestPoint) {
      const uploadPoint: LocationPoint & { pointId: string } = speedPaused
        ? { ...newestPoint, speed: null }
        : newestPoint;
      const enqueueResult = await enqueueOfflinePoints(userId, [uploadPoint]);
      dropped = enqueueResult.dropped;
      await setLastCapturedLocation(uploadPoint.lat, uploadPoint.lng, Date.now()).catch(
        () => undefined
      );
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
    eventLastError = await eventFlushPromise;
    lastError = flush.lastError ?? eventLastError;

    await reportDeviceHealth({
      appState: "background",
      samplingMode: mode,
      foregroundServiceRunning: true,
      lastLocationAt: newestPoint?.recordedAt ?? null,
      lastUploadAt: flush.attempted ? new Date().toISOString() : null,
      lastSuccessAt: flush.sent > 0 ? new Date().toISOString() : null,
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
