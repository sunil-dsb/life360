import { reportPlaceEvent } from "./locations";
import {
  getPendingPlaceEvents,
  getPlaceEventQueueCount,
  markPlaceEventAttempt,
  removePlaceEvents,
} from "./localGeofenceStore";

export interface PlaceEventFlushResult {
  sent: number;
  remaining: number;
  lastError: string | null;
  attempted: boolean;
}

// Only permanently invalid events are dropped. Auth/session/network/missing
// RPC errors stay queued so they can succeed after reconnect or migration.
const PERMANENT_ERROR_CODES = new Set([
  "22023", // invalid_parameter_value
  "22P02", // invalid_text_representation
  "P0002", // place not found
]);

function isPermanentPlaceEventError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code && PERMANENT_ERROR_CODES.has(e.code)) return true;
  const msg = (e?.message ?? String(err)).toLowerCase();
  if (
    e?.code === "42501" &&
    (msg.includes("not a member of this circle") || msg.includes("not assigned"))
  ) {
    return true;
  }
  return (
    msg.includes("invalid event type") ||
    msg.includes("invalid coordinates") ||
    msg.includes("occurredat is outside") ||
    msg.includes("place not found") ||
    msg.includes("not a member of this circle")
  );
}

async function flushPlaceEventsNow(
  userId: string,
  limit: number
): Promise<PlaceEventFlushResult> {
  let sent = 0;
  let lastError: string | null = null;
  let attempted = false;

  const rows = await getPendingPlaceEvents(userId, limit);
  if (rows.length === 0) {
    return {
      sent: 0,
      remaining: await getPlaceEventQueueCount(userId),
      lastError: null,
      attempted: false,
    };
  }

  const now = Date.now();
  for (const row of rows) {
    // Preserve occurrence order: if the oldest event is still in backoff,
    // later events must wait behind it instead of arriving out of order.
    if (row.next_attempt_at > now) break;

    attempted = true;
    try {
      await reportPlaceEvent({
        clientEventId: row.client_event_id,
        placeId: row.place_id,
        eventType: row.event_type,
        occurredAt: row.occurred_at,
        lat: row.lat,
        lng: row.lng,
        accuracy: row.accuracy,
        isPassThrough: row.is_pass_through === 1,
      });
      await removePlaceEvents([row.id]);
      sent += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError = message;
      if (isPermanentPlaceEventError(err)) {
        await removePlaceEvents([row.id]);
        continue;
      }
      await markPlaceEventAttempt([row.id], message);
      break;
    }
  }

  return {
    sent,
    remaining: await getPlaceEventQueueCount(userId),
    lastError,
    attempted,
  };
}

let flushChain: Promise<void> = Promise.resolve();

/**
 * Flush queued arrival/left events oldest-first. Calls are serialized so a
 * newly detected event cannot be missed while an earlier flush is in flight.
 */
export function flushPlaceEvents(
  userId: string,
  limit = 50
): Promise<PlaceEventFlushResult> {
  const run = flushChain.then(
    () => flushPlaceEventsNow(userId, limit),
    () => flushPlaceEventsNow(userId, limit)
  );
  flushChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}
