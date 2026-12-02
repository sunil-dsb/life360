import * as TaskManager from "expo-task-manager";
import * as Location from "expo-location";
import * as Battery from "expo-battery";

import { sendLocationsBatch } from "../services/locations";
import {
  getDeviceId,
  enqueueOfflinePoints,
  getOfflineQueue,
  removeOfflineQueueItem,
  getOfflineQueueCount,
} from "@/lib/db";

const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const MAX_QUEUE_SIZE = 200;

interface LocationPoint {
  lat: number;
  lng: number;
  batteryLevel?: number;
  isCharging?: boolean;
  recordedAt?: string;
}

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error("Background location task error:", error);
    return;
  }
  if (!data) return;

  const { locations } = data as any;
  const location = locations?.[0];
  if (!location) return;

  const deviceId = await getDeviceId();
  if (!deviceId) return;

  try {
    const batteryLevel = await Battery.getBatteryLevelAsync();
    const batteryState = await Battery.getBatteryStateAsync();
    const isCharging =
      batteryState === Battery.BatteryState.CHARGING ||
      batteryState === Battery.BatteryState.FULL;

    const point: LocationPoint = {
      lat: location.coords.latitude,
      lng: location.coords.longitude,
      batteryLevel: Math.round(batteryLevel * 100),
      isCharging,
      recordedAt: new Date().toISOString(),
    };

    // Check queue size before adding
    const queueCount = await getOfflineQueueCount();

    // Build batch: queued points first, then new point
    const batch: LocationPoint[] = [];

    if (queueCount > 0) {
      const queued = await getOfflineQueue();
      // Cap total batch size
      const remainingSlots = MAX_QUEUE_SIZE - 1;
      const queuedToSend = queued.slice(0, remainingSlots);
      for (const q of queuedToSend) {
        try {
          const parsed = JSON.parse(q.points) as LocationPoint[];
          batch.push(...parsed);
        } catch (e) {
          // Skip malformed queue entries
        }
        await removeOfflineQueueItem(q.id);
      }
    }

    batch.push(point);

    // If batch exceeds MAX_QUEUE_SIZE, trim
    if (batch.length > MAX_QUEUE_SIZE) {
      batch.length = MAX_QUEUE_SIZE;
    }

    try {
      await sendLocationsBatch(deviceId, batch);
      // Successfully sent - no need to re-queue
    } catch (err) {
      // Network failed - save to offline queue
      const remainingPoints = batch.slice(1); // keep the new point for retry
      if (remainingPoints.length > 0) {
        const currentCount = await getOfflineQueueCount();
        const spaceLeft = MAX_QUEUE_SIZE - currentCount;
        const pointsToSave = remainingPoints.slice(0, spaceLeft);
        if (pointsToSave.length > 0) {
          await enqueueOfflinePoints(deviceId, JSON.stringify(pointsToSave));
        }
      }
    }
  } catch (err) {
    console.error("Background location task failed:", err);
  }
});
