import { runSerializedDatabaseTask } from "@/lib/db";
import type { LocationPoint } from "../types";
import {
  bgeoPlacesEnabled,
  clearBgeoGeofences,
  syncBgeoGeofences,
} from "./bgeoPlaces";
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

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  return runSerializedDatabaseTask(task);
}

export async function syncPlaceCache(
  circleId: string,
  places: CachedPlaceInput[]
): Promise<void> {
  await replacePlaceCache(circleId, places);
  // BGeo places (serving gate): register native geofences for the synced
  // set. Empty syncs never touch registrations (same transient-empty rule
  // as replacePlaceCache state preservation); explicit clears below do.
  if (places.length > 0) {
    void syncBgeoGeofences(circleId, places).catch(() => undefined);
  }
}

export async function clearLocalGeofenceForCircleSwitch(): Promise<void> {
  await runExclusive(() => clearCircleGeofenceData());
  void clearBgeoGeofences().catch(() => undefined);
}

export async function clearLocalGeofenceForCircle(
  circleId: string
): Promise<void> {
  await runExclusive(() => clearGeofenceDataForCircle(circleId));
  void clearBgeoGeofences().catch(() => undefined);
}

export async function resetLocalGeofenceForPause(): Promise<void> {
  await runExclusive(() => resetStoreForPause());
  void clearBgeoGeofences().catch(() => undefined);
}

export async function clearLocalGeofenceForSignOut(): Promise<void> {
  await runExclusive(() => clearAllLocalGeofenceData());
  void clearBgeoGeofences().catch(() => undefined);
}

/**
 * Process one location fix:
 * 1. store it in the local 48h 3s buffer;
 * 2. evaluate every cached place for the active circle (skipped while
 *    BGeo serving owns places via native geofences — see bgeoPlaces.ts);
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

    // BGeo places (serving gate): arrival/departure detection is owned by
    // native geofences (services/bgeoPlaces.ts) — the 48h buffer above is
    // still recorded, but the JS engine no longer evaluates fixes while
    // BGeo serving is on. Release builds keep the engine path unchanged.
    if (bgeoPlacesEnabled()) return [];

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
