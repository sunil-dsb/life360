import * as TaskManager from "expo-task-manager";
import * as Battery from "expo-battery";

import { sendLocationsBatch } from "../services/locations";
import {
  getDeviceId,
  enqueueOfflinePoints,
  getOfflineQueue,
  getOfflineQueueCount,
  getLastSentLocation,
  removeOfflineQueueItem,
  setLastSentLocation,
} from "@/lib/db";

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
  batteryLevel?: number;
  isCharging?: boolean;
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
  const recent =
    last.sentAt != null && Date.now() - last.sentAt < MIN_SEND_GAP_MS;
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

  const deviceId = await getDeviceId();
  if (!deviceId) return;

  try {
    const batteryLevel = await Battery.getBatteryLevelAsync();
    const batteryState = await Battery.getBatteryStateAsync();
    const isCharging =
      batteryState === Battery.BatteryState.CHARGING ||
      batteryState === Battery.BatteryState.FULL;

    const lastSent = await getLastSentLocation();

    // Build a batch of unique new points, newest last so the server treats the
    // final entry as the current device position.
    const batch: LocationPoint[] = [];
    let newestPoint: LocationPoint | null = null;

    for (const loc of locations) {
      if (!loc?.coords) continue;
      const point: LocationPoint = {
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        batteryLevel: Math.round(batteryLevel * 100),
        isCharging,
        recordedAt: new Date(loc.timestamp ?? Date.now()).toISOString(),
      };

      if (isDuplicatePoint(point, lastSent)) continue;

      batch.push(point);
      newestPoint = point;
    }

    if (batch.length === 0) {
      // Nothing new to send — skip the network call entirely.
      return;
    }

    // Drain the offline queue first so older points are retried alongside the
    // new ones. Items are only removed from the queue after a successful send.
    const queueCount = await getOfflineQueueCount();
    const consumedIds: number[] = [];

    if (queueCount > 0) {
      const queued = await getOfflineQueue();
      const remainingSlots = MAX_QUEUE_SIZE - batch.length;
      const queuedToSend = queued.slice(0, remainingSlots > 0 ? remainingSlots : 0);
      for (const q of queuedToSend) {
        try {
          const parsed = JSON.parse(q.points) as LocationPoint[];
          batch.unshift(...parsed);
          consumedIds.push(q.id);
        } catch {
          // Skip malformed queue entries — drop them so they can't block retry.
          await removeOfflineQueueItem(q.id);
        }
      }
    }

    if (batch.length > MAX_QUEUE_SIZE) {
      batch.length = MAX_QUEUE_SIZE;
    }

    try {
      await sendLocationsBatch(deviceId, batch);
      // Send succeeded — drop the queue rows we consumed and remember the
      // newest point so we can dedupe on the next trigger.
      for (const id of consumedIds) {
        await removeOfflineQueueItem(id);
      }
      if (newestPoint) {
        await setLastSentLocation(
          newestPoint.lat,
          newestPoint.lng,
          Date.now()
        );
      }
    } catch (err) {
      // Backend unreachable — re-queue everything so nothing is lost on retry.
      const pointsToSave = batch.slice(0, MAX_QUEUE_SIZE);
      if (pointsToSave.length > 0) {
        await enqueueOfflinePoints(deviceId, JSON.stringify(pointsToSave));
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
