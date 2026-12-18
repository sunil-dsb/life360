import * as TaskManager from "expo-task-manager";
import * as Battery from "expo-battery";

import { sendLocationsBatch } from "../services/locations";
import {
  enqueueOfflinePoints,
  getOfflineQueue,
  getOfflineQueueCount,
  getLastSentLocation,
  getSharingPaused,
  removeOfflineQueueItems,
  setLastSentLocation,
} from "@/lib/db";
import { getCurrentUserId } from "@/lib/supabase";

const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const MAX_QUEUE_SIZE = 200;
let isTaskRunning = false;

// Dedupe thresholds: don't re-post a point if it's essentially the same
// (< 3 m) as the last one we sent AND less than 60 seconds have passed.
// Moving → posts every ~3s. Standing still → one heartbeat per minute.
const COORD_TOLERANCE = 0.000027; // ~3 meters
const MIN_SEND_GAP_MS = 60_000;

interface LocationPoint {
  lat: number;
  lng: number;
  batteryLevel?: number | null;
  isCharging?: boolean;
  accuracy?: number | null;
  speed?: number | null;
  recordedAt?: string;
}

function isDuplicatePoint(
  point: LocationPoint,
  last: { lat: number | null; lng: number | null; sentAt: number | null } | null
): boolean {
  if (!last || last.lat == null || last.lng == null) return false;
  const latDiff = Math.abs(point.lat - last.lat);
  const lngDiff = Math.abs(point.lng - last.lng);
  const sameCoords = latDiff <= COORD_TOLERANCE && lngDiff <= COORD_TOLERANCE;
  const recent = last.sentAt != null && Date.now() - last.sentAt < MIN_SEND_GAP_MS;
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
  if (isTaskRunning) return;

  isTaskRunning = true;
  try {
    const userId = await getCurrentUserId();
    if (!userId) return;

    // User paused sharing , record nothing while paused.
    const paused = await getSharingPaused().catch(() => false);
    if (paused) return;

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

    const lastSent = await getLastSentLocation();

    const freshBatch: LocationPoint[] = [];
    let newestPoint: LocationPoint | null = null;

    for (const loc of locations) {
      if (!loc?.coords) continue;
      if (
        !Number.isFinite(loc.coords.latitude) ||
        !Number.isFinite(loc.coords.longitude)
      ) {
        continue;
      }
      const point: LocationPoint = {
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        batteryLevel,
        isCharging,
        accuracy: loc.coords.accuracy ?? null,
        speed: loc.coords.speed ?? null,
        recordedAt: new Date(loc.timestamp ?? Date.now()).toISOString(),
      };

      if (isDuplicatePoint(point, lastSent)) continue;

      freshBatch.push(point);
      newestPoint = point;
    }

    if (freshBatch.length === 0) return;

    const queueCount = await getOfflineQueueCount();
    const queuedPoints: LocationPoint[] = [];
    const consumedIds: number[] = [];
    const malformedIds: number[] = [];

    if (queueCount > 0) {
      const queued = await getOfflineQueue(20);
      const remainingSlots = Math.max(0, MAX_QUEUE_SIZE - freshBatch.length);
      for (const q of queued) {
        if (q.user_id !== userId) continue;
        if (queuedPoints.length >= remainingSlots) break;
        try {
          const parsed = JSON.parse(q.points) as LocationPoint[];
          if (!Array.isArray(parsed) || parsed.length === 0) {
            malformedIds.push(q.id);
            continue;
          }
          if (
            queuedPoints.length > 0 &&
            queuedPoints.length + parsed.length > remainingSlots
          ) {
            break;
          }
          queuedPoints.push(...parsed.slice(0, remainingSlots - queuedPoints.length));
          consumedIds.push(q.id);
        } catch {
          malformedIds.push(q.id);
        }
      }
    }

    if (malformedIds.length > 0) {
      await removeOfflineQueueItems(malformedIds).catch(() => undefined);
    }

    const sendBatch = [...queuedPoints, ...freshBatch].slice(0, MAX_QUEUE_SIZE);

    try {
      await sendLocationsBatch(sendBatch);
      await removeOfflineQueueItems(consumedIds);
      if (newestPoint) {
        await setLastSentLocation(newestPoint.lat, newestPoint.lng, Date.now());
      }
    } catch (err) {
      // Only store the fresh points from this tick — old queued rows remain in
      // offline_queue until uploaded, preventing quadratic duplicate growth.
      if (freshBatch.length > 0) {
        await enqueueOfflinePoints(userId, JSON.stringify(freshBatch));
      }
      console.warn(
        "Background location send failed, points retained in offline queue:",
        err instanceof Error ? err.message : err
      );
    }
  } catch (err) {
    console.error("Background location task failed:", err);
  } finally {
    isTaskRunning = false;
  }
});
