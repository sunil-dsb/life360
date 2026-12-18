import {
  enqueueOfflinePoints,
  getDueOfflinePoints,
  getOfflineQueueCount,
  incrementDroppedPoints,
  markOfflineAttempt,
  removeOfflineQueueItems,
  setLastSentLocation,
} from "@/lib/db";
import { sendLocationsBatch } from "./locations";
import type { LocationPoint } from "../types";

const UPLOAD_CHUNK_SIZE = 100;

export function newPointId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function withPointId(point: LocationPoint): LocationPoint & { pointId: string } {
  const now = Date.now();
  const raw = point.recordedAt ? Date.parse(point.recordedAt) : now;
  const recordedMs = Number.isFinite(raw) ? Math.min(raw, now) : now;
  return {
    ...point,
    pointId: point.pointId ?? newPointId(),
    recordedAt: new Date(recordedMs).toISOString(),
  };
}

// Only data validation errors are permanent. Auth/session/permission errors and
// missing RPCs must stay queued: they can succeed after sign-in, connectivity,
// or a migration deployment.
const PERMANENT_ERROR_CODES = new Set([
  "22023", // invalid_parameter_value
  "22P02", // invalid_text_representation
]);

/** PostgreSQL/PostgREST validation errors that will never succeed on retry. */
function isPermanentUploadError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code && PERMANENT_ERROR_CODES.has(e.code)) return true;
  if (e?.code === "42501" || e?.code === "PGRST202" || e?.code === "42702") return false;
  const msg = (e?.message ?? String(err)).toLowerCase();
  return (
    msg.includes("invalid coordinates") ||
    msg.includes("recordedat is outside") ||
    msg.includes("battery_level") ||
    msg.includes("battery must be between") ||
    msg.includes("batch must contain") ||
    msg.includes("point needs a valid pointid")
  );
}

export interface FlushResult {
  sent: number;
  remaining: number;
  lastError: string | null;
  latestRecordedAt?: string;
  attempted: boolean;
  deadLettered: number;
}

/**
 * Flush due points oldest-first. Points are removed only after the ingest RPC
 * acknowledges the chunk; failed chunks get a timestamped exponential backoff.
 */
export async function flushPendingLocations(
  userId: string,
  limit = UPLOAD_CHUNK_SIZE
): Promise<FlushResult> {
  let sent = 0;
  let lastError: string | null = null;
  let latestRecordedAt: string | undefined;
  let deadLettered = 0;

  const rows = await getDueOfflinePoints(userId, limit);
  if (rows.length === 0) {
    return {
      sent: 0,
      remaining: await getOfflineQueueCount(userId),
      lastError: null,
      attempted: false,
      deadLettered: 0,
    };
  }

  const validRows: typeof rows = [];
  const points: (LocationPoint & { pointId: string })[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.payload) as LocationPoint;
      if (!parsed || typeof parsed.lat !== "number" || typeof parsed.lng !== "number") {
        await removeOfflineQueueItems([row.id]);
        continue;
      }
      validRows.push(row);
      points.push(withPointId({ ...parsed, pointId: parsed.pointId ?? row.point_id }));
    } catch {
      // Malformed rows can never succeed; drop so they do not block the queue.
      await removeOfflineQueueItems([row.id]);
    }
  }

  for (let offset = 0; offset < validRows.length; offset += UPLOAD_CHUNK_SIZE) {
    const rowsChunk = validRows.slice(offset, offset + UPLOAD_CHUNK_SIZE);
    const pointsChunk = points.slice(offset, offset + UPLOAD_CHUNK_SIZE);
    try {
      await sendLocationsBatch(pointsChunk);
      await removeOfflineQueueItems(rowsChunk.map((r) => r.id));
      sent += rowsChunk.length;

      const newest = [...pointsChunk].sort(
        (a, b) =>
          new Date(a.recordedAt ?? 0).getTime() - new Date(b.recordedAt ?? 0).getTime()
      )[pointsChunk.length - 1];
      if (newest) {
        latestRecordedAt = newest.recordedAt;
        await setLastSentLocation(newest.lat, newest.lng, Date.now()).catch(() => undefined);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastError = message;

      if (!isPermanentUploadError(err)) {
        // Transient (network/5xx/rate-limit): retry the chunk later.
        await markOfflineAttempt(rowsChunk.map((r) => r.id), message);
        break;
      }

      // One invalid point must not poison the whole chunk. Retry points
      // individually, dead-lettering only the permanently rejected ones.
      let transientFailure = false;
      for (let i = 0; i < rowsChunk.length; i += 1) {
        const row = rowsChunk[i];
        const point = pointsChunk[i];
        try {
          await sendLocationsBatch([point]);
          await removeOfflineQueueItems([row.id]);
          sent += 1;
          latestRecordedAt = point.recordedAt;
          await setLastSentLocation(point.lat, point.lng, Date.now()).catch(() => undefined);
        } catch (singleErr) {
          const singleMessage =
            singleErr instanceof Error ? singleErr.message : String(singleErr);
          if (isPermanentUploadError(singleErr)) {
            await removeOfflineQueueItems([row.id]);
            await incrementDroppedPoints(1);
            deadLettered += 1;
            lastError = singleMessage;
          } else {
            await markOfflineAttempt([row.id], singleMessage);
            lastError = singleMessage;
            transientFailure = true;
            break;
          }
        }
      }
      if (transientFailure) break;
    }
  }

  return {
    sent,
    remaining: await getOfflineQueueCount(userId),
    lastError,
    latestRecordedAt,
    attempted: true,
    deadLettered,
  };
}

/**
 * Durable-first upload: persist every point locally, then attempt to flush all
 * due points. A process kill after enqueue cannot lose a point.
 */
export async function queueAndUploadLocations(
  userId: string,
  points: LocationPoint[]
): Promise<FlushResult & { dropped: number }> {
  const prepared = points.map(withPointId);
  const { dropped } = await enqueueOfflinePoints(userId, prepared);
  const result = await flushPendingLocations(userId);
  return { ...result, dropped };
}
