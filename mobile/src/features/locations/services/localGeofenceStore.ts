import {
  getDatabase,
  runInDatabaseTransaction,
  runSerializedDatabaseTask,
} from "@/lib/db";
import type {
  GeofenceEvent,
  GeofenceFix,
  GeofencePlace,
  PlaceGeofenceState,
} from "./localGeofenceEngine";

const LOCATION_BUFFER_RETENTION_MS = 48 * 60 * 60 * 1000;
const EVENT_QUEUE_RETENTION_MS = 31 * 24 * 60 * 60 * 1000;

export interface CachedPlaceInput {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
}

export interface LocalPlaceEvent extends GeofenceEvent {
  clientEventId: string;
}

export interface QueuedPlaceEvent {
  id: number;
  client_event_id: string;
  user_id: string;
  place_id: string;
  circle_id: string;
  place_name: string;
  event_type: "arrived" | "left";
  occurred_at: number;
  lat: number;
  lng: number;
  accuracy: number | null;
  is_pass_through: number;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
}

/**
 * Replace the active circle's cached places. Place state is kept for places
 * that still exist, and removed places lose their local state/queued events.
 */
export async function replacePlaceCache(
  circleId: string,
  places: CachedPlaceInput[]
): Promise<void> {
  const valid = places.filter(
    (place) =>
      place &&
      typeof place.id === "string" &&
      place.id.length > 0 &&
      Number.isFinite(place.lat) &&
      Number.isFinite(place.lng) &&
      Number.isFinite(place.radiusMeters) &&
      place.radiusMeters > 0
  );
  const now = Date.now();

  await runInDatabaseTransaction(async (database) => {
    await database.runAsync("DELETE FROM place_cache");
    for (const place of valid) {
      await database.runAsync(
        `INSERT INTO place_cache
          (id, circle_id, name, lat, lng, radius_meters, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          place.id,
          circleId,
          place.name || "Place",
          place.lat,
          place.lng,
          place.radiusMeters,
          now,
        ]
      );
    }

    if (valid.length === 0) {
      // An empty sync must never wipe geofence state or queued events: it can
      // be transient (places not yet loaded, assignment filter excluding this
      // member, or a paused payload racing a relaunch). Deleting state here
      // silently re-baselines the next fix and drops the pending
      // arrival/departure transition. State for places that no longer exist
      // is cleaned up by the NOT IN delete on the next non-empty sync, and
      // intentional wipes (pause toggle, circle switch, sign-out) call the
      // explicit clear* functions instead.
      return;
    }

    if (valid.length <= 500) {
      const ids = valid.map((place) => place.id);
      const placeholders = ids.map(() => "?").join(",");
      await database.runAsync(
        `DELETE FROM place_state WHERE place_id NOT IN (${placeholders})`,
        ids
      );
      await database.runAsync(
        `DELETE FROM place_event_queue WHERE place_id NOT IN (${placeholders})`,
        ids
      );
    }
  });
}

export async function getCachedPlaces(circleId: string): Promise<GeofencePlace[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{
    id: string;
    circle_id: string;
    name: string;
    lat: number;
    lng: number;
    radius_meters: number;
  }>(
    `SELECT id, circle_id, name, lat, lng, radius_meters
     FROM place_cache
     WHERE circle_id = ?
     ORDER BY id ASC`,
    [circleId]
  );
  return rows.map((row) => ({
    id: row.id,
    circleId: row.circle_id,
    name: row.name,
    lat: Number(row.lat),
    lng: Number(row.lng),
    radiusMeters: Number(row.radius_meters),
  }));
}

export async function getPlaceState(
  userId: string,
  placeId: string
): Promise<PlaceGeofenceState | null> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{
    place_id: string;
    is_inside: number;
    inside_since: number | null;
    inside_streak: number;
    outside_since: number | null;
    last_fix_at: number | null;
    last_lat: number | null;
    last_lng: number | null;
    last_transition_at: number | null;
  }>(
    `SELECT place_id, is_inside, inside_since, inside_streak, outside_since,
            last_fix_at, last_lat, last_lng, last_transition_at
     FROM place_state
     WHERE user_id = ? AND place_id = ?`,
    [userId, placeId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    placeId: row.place_id,
    isInside: row.is_inside === 1,
    insideSince: row.inside_since,
    insideStreak: Number(row.inside_streak) || 0,
    outsideSince: row.outside_since,
    lastFixAt: row.last_fix_at,
    lastLat: row.last_lat,
    lastLng: row.last_lng,
    lastTransitionAt: row.last_transition_at,
  };
}

export async function savePlaceState(
  userId: string,
  state: PlaceGeofenceState
): Promise<void> {
  const database = await getDatabase();
  await database.runAsync(
    `INSERT INTO place_state (
       user_id, place_id, is_inside, inside_since, inside_streak,
       outside_since, last_fix_at, last_lat, last_lng,
       last_transition_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, place_id) DO UPDATE SET
       is_inside = excluded.is_inside,
       inside_since = excluded.inside_since,
       inside_streak = excluded.inside_streak,
       outside_since = excluded.outside_since,
       last_fix_at = excluded.last_fix_at,
       last_lat = excluded.last_lat,
       last_lng = excluded.last_lng,
       last_transition_at = excluded.last_transition_at,
       updated_at = excluded.updated_at`,
    [
      userId,
      state.placeId,
      state.isInside ? 1 : 0,
      state.insideSince,
      state.insideStreak,
      state.outsideSince,
      state.lastFixAt,
      state.lastLat,
      state.lastLng,
      state.lastTransitionAt,
      Date.now(),
    ]
  );
}

export async function appendLocationBuffer(
  userId: string,
  fix: GeofenceFix
): Promise<void> {
  if (
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lng) ||
    !Number.isFinite(fix.recordedAt)
  ) {
    return;
  }
  const database = await getDatabase();
  const now = Date.now();
  await database.runAsync(
    `INSERT INTO location_buffer
      (user_id, recorded_at, lat, lng, accuracy, speed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      fix.recordedAt,
      fix.lat,
      fix.lng,
      fix.accuracy ?? null,
      fix.speed ?? null,
      now,
    ]
  );
  await database.runAsync(
    "DELETE FROM location_buffer WHERE recorded_at < ?",
    [now - LOCATION_BUFFER_RETENTION_MS]
  );
}

export async function enqueuePlaceEvent(
  userId: string,
  event: LocalPlaceEvent
): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();
  await database.runAsync(
    `INSERT OR IGNORE INTO place_event_queue (
       client_event_id, user_id, place_id, circle_id, place_name,
       event_type, occurred_at, lat, lng, accuracy, is_pass_through,
       attempts, next_attempt_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    [
      event.clientEventId,
      userId,
      event.placeId,
      event.circleId,
      event.placeName,
      event.eventType,
      event.occurredAt,
      event.lat,
      event.lng,
      event.accuracy,
      event.isPassThrough ? 1 : 0,
      now,
    ]
  );
  await database.runAsync(
    "DELETE FROM place_event_queue WHERE occurred_at < ?",
    [now - EVENT_QUEUE_RETENTION_MS]
  );
}

export async function getPendingPlaceEvents(
  userId: string,
  limit = 50
): Promise<QueuedPlaceEvent[]> {
  const database = await getDatabase();
  return database.getAllAsync<QueuedPlaceEvent>(
    `SELECT *
     FROM place_event_queue
     WHERE user_id = ?
     ORDER BY occurred_at ASC, id ASC
     LIMIT ?`,
    [userId, limit]
  );
}

export function removePlaceEvents(ids: number[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    for (const id of ids) {
      await database.runAsync("DELETE FROM place_event_queue WHERE id = ?", [id]);
    }
  });
}

export function markPlaceEventAttempt(
  ids: number[],
  errorMessage: string
): Promise<number> {
  if (ids.length === 0) return Promise.resolve(0);
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    let maxDelay = 0;
    for (const id of ids) {
      const rows = await database.getAllAsync<{ attempts: number }>(
        "SELECT attempts FROM place_event_queue WHERE id = ?",
        [id]
      );
      const attempts = (rows[0]?.attempts ?? 0) + 1;
      const base = Math.min(15_000 * Math.pow(4, attempts - 1), 15 * 60 * 1000);
      const jitter = Math.floor(base * 0.2 * Math.random());
      const delayMs = base + jitter;
      maxDelay = Math.max(maxDelay, delayMs);
      await database.runAsync(
        `UPDATE place_event_queue
         SET attempts = ?, next_attempt_at = ?, last_error = ?
         WHERE id = ?`,
        [attempts, Date.now() + delayMs, errorMessage.slice(0, 300), id]
      );
    }
    return maxDelay;
  });
}

export async function getPlaceEventQueueCount(userId: string): Promise<number> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM place_event_queue WHERE user_id = ?",
    [userId]
  );
  return rows[0]?.count ?? 0;
}

/** Circle switch: drop places/state/events for the old circle. */
export async function clearCircleGeofenceData(): Promise<void> {
  const database = await getDatabase();
  await database.execAsync(
    `DELETE FROM place_cache;
     DELETE FROM place_state;
     DELETE FROM place_event_queue;`
  );
}

/** Per-circle pause: drop cached places/state/queued events only if they belong to that circle. */
export async function clearGeofenceDataForCircle(circleId: string): Promise<void> {
  if (!circleId) return;
  const database = await getDatabase();
  await database.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      "DELETE FROM place_state WHERE place_id IN (SELECT id FROM place_cache WHERE circle_id = ?)",
      [circleId]
    );
    await txn.runAsync("DELETE FROM place_cache WHERE circle_id = ?", [circleId]);
    await txn.runAsync("DELETE FROM place_event_queue WHERE circle_id = ?", [circleId]);
  });
}

/** Sharing paused: stop using stale state and drop queued events/buffer. */
export async function resetLocalGeofenceForPause(): Promise<void> {
  const database = await getDatabase();
  await database.execAsync(
    `DELETE FROM place_state;
     DELETE FROM place_event_queue;
     DELETE FROM location_buffer;`
  );
}

/** Sign out / account deletion: remove every local geofence artifact. */
export async function clearAllLocalGeofenceData(): Promise<void> {
  const database = await getDatabase();
  await database.execAsync(
    `DELETE FROM place_cache;
     DELETE FROM place_state;
     DELETE FROM location_buffer;
     DELETE FROM place_event_queue;`
  );
}
