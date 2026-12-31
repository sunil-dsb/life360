import type {
  Geofence,
  GeofenceEvent,
} from "@dc-bgeo/react-native-background-geolocation";

import {
  BGEO_GEOFENCE_LOITERING_DELAY_MS,
  BGEO_SERVING_ENABLED,
} from "@/features/bgeo/config";
import {
  registerBgeoGeofenceHandler,
  registerBgeoGeofenceSyncHook,
} from "@/features/bgeo/services/bgeo";
import { getBgeoNative } from "@/features/bgeo/services/bgeoNative";
import { getCircleId, getSharingPaused, runSerializedDatabaseTask } from "@/lib/db";
import { getCurrentUserId } from "@/lib/supabase";
import type { PlaceGeofenceState } from "./localGeofenceEngine";
import {
  enqueuePlaceEvent,
  getCachedPlaces,
  getPlaceState,
  savePlaceState,
  type CachedPlaceInput,
  type LocalPlaceEvent,
} from "./localGeofenceStore";
import { newPointId } from "./locationQueue";
import { flushPlaceEvents } from "./placeEventQueue";

/**
 * Places on BGeo native geofences (Stage 1B serving gate).
 *
 * When BGEO_SERVING_ENABLED, place arrive/leave detection moves from the
 * JS engine fed by expo fixes (localGeofenceEngine via
 * processLocationFixForGeofence, which skips evaluation under this gate)
 * to BGeo native geofences: circles are registered with addGeofences()
 * whenever the places cache syncs, and ENTER/EXIT events — foreground JS
 * or headless — are turned into the same LocalPlaceEvent rows the existing
 * place_event_queue + flushPlaceEvents path already sends to the server.
 *
 * Behaviour mapping from the JS engine:
 * - Departure confirmation: loiteringDelay 120s mirrors the old
 *   "outside exit boundary continuously for 2 minutes" rule.
 * - Arrival: native ENTER fires on the first qualifying fix instead of
 *   the old 4-consecutive-fix streak (faster alerts; accepted change).
 * - First observation per place is a silent baseline (no event), matching
 *   the JS engine's first-fix baseline — prevents a burst of false
 *   "arrived" alerts when geofences are (re)registered while the user is
 *   already inside.
 * - Pass-through (drive-through) detection has no native equivalent and
 *   is dropped under this gate.
 *
 * Everything is gated on BGEO_SERVING_ENABLED before touching the native
 * bridge, so release builds (serving off) never load BGeo and keep the JS
 * engine path byte-for-byte.
 */

export function bgeoPlacesEnabled(): boolean {
  return BGEO_SERVING_ENABLED;
}

async function isSharingPausedFailClosed(): Promise<boolean> {
  try {
    return await getSharingPaused();
  } catch {
    return true;
  }
}

function toGeofence(circleId: string, place: CachedPlaceInput): Geofence {
  return {
    identifier: place.id,
    latitude: place.lat,
    longitude: place.lng,
    radius: place.radiusMeters,
    notifyOnEntry: true,
    notifyOnExit: true,
    loiteringDelay: BGEO_GEOFENCE_LOITERING_DELAY_MS,
    extras: { circleId, placeName: place.name || "Place" },
  };
}

/**
 * Reconcile registered native geofences with the synced places cache:
 * remove stale identifiers, upsert the current set. Called fire-and-forget
 * from syncPlaceCache (non-empty syncs only) and from the BGeo reconcile
 * hook after engine (re)start.
 */
export async function syncBgeoGeofences(
  circleId: string,
  places: CachedPlaceInput[]
): Promise<void> {
  if (!BGEO_SERVING_ENABLED) return;
  try {
    const native = getBgeoNative();
    const desiredIds = new Set(places.map((p) => p.id));
    const existing = await native.getGeofences().catch(() => []);
    for (const geo of existing) {
      if (geo?.identifier && !desiredIds.has(geo.identifier)) {
        await native.removeGeofence(geo.identifier).catch(() => undefined);
      }
    }
    if (places.length > 0) {
      await native.addGeofences(places.map((p) => toGeofence(circleId, p)));
    }
    console.log(`[BGEO-PLACES] synced ${places.length} geofence(s)`);
  } catch (e) {
    console.warn(
      "[BGEO-PLACES] geofence sync failed:",
      e instanceof Error ? e.message : e
    );
  }
}

/** Remove every registered geofence (pause / circle switch / sign-out). */
export async function clearBgeoGeofences(): Promise<void> {
  if (!BGEO_SERVING_ENABLED) return;
  try {
    await getBgeoNative().removeGeofences();
    console.log("[BGEO-PLACES] geofences cleared");
  } catch (e) {
    console.warn(
      "[BGEO-PLACES] clearing geofences failed:",
      e instanceof Error ? e.message : e
    );
  }
}

/**
 * Re-register from the local places cache. Runs after every successful
 * BGeo (re)start so resume-after-pause restores circles without waiting
 * for the next server places sync. An empty cache is transient (mirrors
 * the replacePlaceCache empty-sync rule) and never wipes registrations;
 * explicit clear paths call clearBgeoGeofences instead.
 */
async function syncBgeoGeofencesFromCache(): Promise<void> {
  if (!BGEO_SERVING_ENABLED) return;
  const circleId = await getCircleId().catch(() => null);
  if (!circleId) {
    await clearBgeoGeofences();
    return;
  }
  const places = await getCachedPlaces(circleId).catch(() => []);
  if (places.length === 0) return;
  await syncBgeoGeofences(circleId, places);
}

function eventAccuracy(value: unknown): number | null {
  const accuracy = typeof value === "number" ? value : null;
  if (accuracy == null || accuracy < 0 || accuracy >= 10000) return null;
  return Number.isFinite(accuracy) ? accuracy : null;
}

/**
 * Turn one native ENTER/EXIT into place_state + a queued LocalPlaceEvent,
 * then flush. Shared by the foreground onGeofence subscription (wired in
 * bgeo.ts via the handler registry) and the headless "geofence" task.
 * Drops silently while paused (fail-closed), on duplicate transitions,
 * and for the first observation of a place (baseline).
 */
export async function handleBgeoGeofenceEvent(
  event: GeofenceEvent
): Promise<void> {
  if (!BGEO_SERVING_ENABLED) return;
  const action = event.action;
  if (action !== "ENTER" && action !== "EXIT") return;
  if (!event.identifier) return;
  if (await isSharingPausedFailClosed()) {
    console.warn("[BGEO-PLACES] geofence event dropped: sharing is paused");
    return;
  }

  const coords = event.location?.coords ?? null;
  const lat =
    typeof coords?.latitude === "number" ? coords.latitude : NaN;
  const lng =
    typeof coords?.longitude === "number" ? coords.longitude : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const timestampMs = Date.parse(event.location?.timestamp ?? "");
  const occurredAt = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const accuracy = eventAccuracy(coords?.accuracy);
  const inside = action === "ENTER";

  const enqueuedUserId = await runSerializedDatabaseTask(async () => {
    const userId = await getCurrentUserId().catch(() => null);
    if (!userId) return null;

    const extras = event.extras ?? {};
    let circleId =
      typeof extras.circleId === "string" && extras.circleId
        ? extras.circleId
        : null;
    let placeName =
      typeof extras.placeName === "string" && extras.placeName
        ? extras.placeName
        : null;
    if (!circleId || !placeName) {
      const cachedCircleId = await getCircleId().catch(() => null);
      const cached =
        cachedCircleId != null
          ? (await getCachedPlaces(cachedCircleId).catch(() => [])).find(
              (p) => p.id === event.identifier
            ) ?? null
          : null;
      if (!cached) {
        console.warn(
          `[BGEO-PLACES] no cached place for geofence ${event.identifier}; event dropped`
        );
        return null;
      }
      circleId = circleId ?? cached.circleId;
      placeName = placeName ?? cached.name;
    }

    const previous = await getPlaceState(userId, event.identifier);
    const baseState: PlaceGeofenceState = {
      placeId: event.identifier,
      isInside: inside,
      insideSince: inside ? occurredAt : null,
      insideStreak: 0,
      outsideSince: null,
      lastFixAt: occurredAt,
      lastLat: lat,
      lastLng: lng,
      lastTransitionAt: previous?.lastTransitionAt ?? null,
    };

    // First observation: silent baseline (mirrors the JS engine).
    if (!previous || previous.lastFixAt == null) {
      await savePlaceState(userId, baseState);
      console.log(
        `[BGEO-PLACES] baseline ${inside ? "inside" : "outside"} ${placeName}`
      );
      return null;
    }

    // Duplicate/spurious repeat of the state we already believe.
    if (previous.isInside === inside) {
      await savePlaceState(userId, {
        ...previous,
        lastFixAt: occurredAt,
        lastLat: lat,
        lastLng: lng,
      });
      return null;
    }

    await savePlaceState(userId, {
      ...baseState,
      lastTransitionAt: occurredAt,
    });
    const queued: LocalPlaceEvent = {
      placeId: event.identifier,
      circleId,
      placeName,
      eventType: inside ? "arrived" : "left",
      occurredAt,
      lat,
      lng,
      accuracy,
      isPassThrough: false,
      clientEventId: newPointId(),
    };
    await enqueuePlaceEvent(userId, queued);
    console.log(
      `[BGEO-PLACES] ${queued.eventType} ${placeName} lat=${lat.toFixed(5)} lng=${lng.toFixed(5)}`
    );
    return userId;
  }).catch((e) => {
    console.warn(
      "[BGEO-PLACES] geofence event processing failed:",
      e instanceof Error ? e.message : e
    );
    return null;
  });

  // Flush outside the serialized DB task (it takes the same queue itself).
  if (enqueuedUserId) {
    void flushPlaceEvents(enqueuedUserId).catch(() => undefined);
  }
}

// Wire the bridges once, at import time. Inert when serving is off: the
// handler gates internally and bgeo.ts never subscribes in that mode.
registerBgeoGeofenceHandler(handleBgeoGeofenceEvent);
registerBgeoGeofenceSyncHook(syncBgeoGeofencesFromCache);
