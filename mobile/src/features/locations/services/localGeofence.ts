import type { LocationPoint } from "../types";
import { newPointId } from "./locationQueue";
import { evaluatePlaceGeofence, type GeofenceFix } from "./localGeofenceEngine";
import {
  appendLocationBuffer,
  clearAllLocalGeofenceData,
  clearCircleGeofenceData,
  clearGeofenceDataForCircle,
  enqueuePlaceEvent,
  getCachedPlaces,
  getPlaceState,
  replacePlaceCache,
  resetLocalGeofenceForPause as resetStoreForPause,
  savePlaceState,
  type CachedPlaceInput,
  type LocalPlaceEvent,
} from "./localGeofenceStore";

let geofenceChain: Promise<void> = Promise.resolve();

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = geofenceChain.then(task, task);
  geofenceChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function syncPlaceCache(
  circleId: string,
  places: CachedPlaceInput[]
): Promise<void> {
  return runExclusive(() => replacePlaceCache(circleId, places));
}

export function clearLocalGeofenceForCircleSwitch(): Promise<void> {
  return runExclusive(() => clearCircleGeofenceData());
}

export function clearLocalGeofenceForCircle(circleId: string): Promise<void> {
  return runExclusive(() => clearGeofenceDataForCircle(circleId));
}

export function resetLocalGeofenceForPause(): Promise<void> {
  return runExclusive(() => resetStoreForPause());
}

export function clearLocalGeofenceForSignOut(): Promise<void> {
  return runExclusive(() => clearAllLocalGeofenceData());
}

/**
 * Process one location fix:
 * 1. store it in the local 48h 3s buffer;
 * 2. evaluate every cached place for the active circle;
 * 3. queue any confirmed arrival/left event (idempotent client event id).
 *
 * Caller flushes the queue (placeEventQueue.flushPlaceEvents) to send events
 * immediately and update server state + push notifications.
 */
export function processLocationFixForGeofence(
  userId: string,
  circleId: string | null,
  point: LocationPoint
): Promise<LocalPlaceEvent[]> {
  return runExclusive(async () => {
    const rawRecordedAt = point.recordedAt
      ? Date.parse(point.recordedAt)
      : Date.now();
    const recordedAt = Number.isFinite(rawRecordedAt) ? rawRecordedAt : Date.now();
    const fix: GeofenceFix = {
      lat: point.lat,
      lng: point.lng,
      accuracy: point.accuracy ?? null,
      speed: point.speed ?? null,
      recordedAt,
    };

    if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return [];

    await appendLocationBuffer(userId, fix);

    if (!circleId) return [];
    const places = await getCachedPlaces(circleId);
    if (places.length === 0) return [];

    const events: LocalPlaceEvent[] = [];
    for (const place of places) {
      const previous = await getPlaceState(userId, place.id);
      const result = evaluatePlaceGeofence(place, previous, fix);

      if (result.state !== previous && result.state.lastFixAt != null) {
        await savePlaceState(userId, result.state);
      }

      if (!result.event) continue;
      const queued: LocalPlaceEvent = {
        ...result.event,
        clientEventId: newPointId(),
      };
      await enqueuePlaceEvent(userId, queued);
      events.push(queued);
    }

    return events;
  });
}
