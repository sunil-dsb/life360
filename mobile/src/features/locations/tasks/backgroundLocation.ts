import * as TaskManager from "expo-task-manager";
import * as Battery from "expo-battery";

import { sendLocationsBatch } from "../services/locations";
import {
  enqueueOfflinePoints,
  getOfflineQueue,
  getOfflineQueueCount,
  getLastSentLocation,
  getSharingPaused,
  removeOfflineQueueItem,
  setLastSentLocation,
} from "@/lib/db";
import { getCurrentUserId } from "@/lib/supabase";

const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const MAX_QUEUE_SIZE = 200;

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

  const userId = await getCurrentUserId();
  if (!userId) return;

  // User paused sharing — record nothing while paused.
  const paused = await getSharingPaused().catch(() => false);
  if (paused) return;

  try {
    const batteryLevel = await Battery.getBatteryLevelAsync();
    const batteryState = await Battery.getBatteryStateAsync();
    const isCharging =
      batteryState === Battery.BatteryState.CHARGING ||
      batteryState === Battery.BatteryState.FULL;

    const lastSent = await getLastSentLocation();

    const batch: LocationPoint[] = [];
    let newestPoint: LocationPoint | null = null;

    for (const loc of locations) {
      if (!loc?.coords) continue;
      const point: LocationPoint = {
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        batteryLevel: Math.round(batteryLevel * 100),
        isCharging,
        accuracy: loc.coords.accuracy ?? null,
        speed: loc.coords.speed ?? null,
        recordedAt: new Date(loc.timestamp ?? Date.now()).toISOString(),
      };

      if (isDuplicatePoint(point, lastSent)) continue;

      batch.push(point);
      newestPoint = point;
    }

    if (batch.length === 0) return;

    const queueCount = await getOfflineQueueCount();
    const consumedIds: number[] = [];

    if (queueCount > 0) {
      const queued = await getOfflineQueue();
      const remainingSlots = MAX_QUEUE_SIZE - batch.length;
      const queuedToSend = queued.slice(0, remainingSlots > 0 ? remainingSlots : 0);
      for (const q of queuedToSend) {
        if (q.user_id !== userId) continue;
        try {
          const parsed = JSON.parse(q.points) as LocationPoint[];
          batch.unshift(...parsed);
          consumedIds.push(q.id);
        } catch {
          await removeOfflineQueueItem(q.id);
        }
      }
    }

    if (batch.length > MAX_QUEUE_SIZE) {
      batch.length = MAX_QUEUE_SIZE;
    }

    try {
      await sendLocationsBatch(batch);
      for (const id of consumedIds) {
        await removeOfflineQueueItem(id);
      }
      if (newestPoint) {
        await setLastSentLocation(newestPoint.lat, newestPoint.lng, Date.now());
      }
    } catch (err) {
      const pointsToSave = batch.slice(0, MAX_QUEUE_SIZE);
      if (pointsToSave.length > 0) {
        await enqueueOfflinePoints(userId, JSON.stringify(pointsToSave));
      }
      console.warn(
        "Background location send failed, points retained in offline queue:",
        err instanceof Error ? err.message : err
      );
    }
  } catch (err) {
    console.error("Background location task failed:", err);
  }
});
