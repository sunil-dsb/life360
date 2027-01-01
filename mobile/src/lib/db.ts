import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";

import {
  formatHardwareDeviceKey,
  resolveDeviceKeyTransition,
} from "../features/settings/services/devicePolicy";
import { getAndroidId } from "../../modules/sos-alarm";

const DB_NAME = "safecordon_v1.db";
const MAX_OFFLINE_QUEUE = 200;
const BUSY_TIMEOUT_MS = 10_000;
const BUSY_RETRY_DELAYS_MS = [50, 150, 400];

let db: SQLite.SQLiteDatabase | null = null;
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let serializedTaskChain: Promise<void> = Promise.resolve();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDatabaseBusyError(error: unknown): boolean {
  const e = error as { code?: number | string; message?: string } | null;
  const rawCode =
    typeof e?.code === "number"
      ? e.code
      : typeof e?.code === "string"
        ? parseInt(e.code, 10)
        : Number.NaN;
  if (Number.isFinite(rawCode)) {
    const code = rawCode & 0xff;
    if (code === 5 || code === 6) return true; // SQLITE_BUSY / SQLITE_LOCKED
  }
  const message = (e?.message ?? String(error)).toLowerCase();
  return (
    message.includes("database is locked") ||
    message.includes("database table is locked") ||
    message.includes("database schema is locked") ||
    message.includes("sqlite_busy") ||
    message.includes("sqlite_locked")
  );
}

async function retryOnDatabaseBusy<T>(task: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (
        !isDatabaseBusyError(error) ||
        attempt >= BUSY_RETRY_DELAYS_MS.length
      ) {
        throw error;
      }
      await delay(BUSY_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/**
 * Serializes database writes (including read-modify-write flows and
 * transactions) in this JS runtime. Use this instead of
 * `withExclusiveTransactionAsync`, which opens a second connection and makes
 * concurrent writes fail immediately with `database is locked`.
 */
export function runSerializedDatabaseTask<T>(task: () => Promise<T>): Promise<T> {
  const run = serializedTaskChain.then(task, task);
  serializedTaskChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function runWrite(
  database: SQLite.SQLiteDatabase,
  source: string,
  params?: any[]
) {
  return retryOnDatabaseBusy(() =>
    params === undefined
      ? database.runAsync(source)
      : database.runAsync(source, params)
  );
}

async function setLocalValueRaw(
  database: SQLite.SQLiteDatabase,
  key: string,
  value: string | null
) {
  if (value == null) {
    await runWrite(database, "DELETE FROM local_identity WHERE key = ?", [key]);
    return;
  }
  await runWrite(
    database,
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    [key, value]
  );
}

async function incrementDroppedPointsRaw(
  database: SQLite.SQLiteDatabase,
  count: number
) {
  if (count <= 0) return;
  const rows = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["droppedPointsCount"]
  );
  const prev = parseInt(rows[0]?.value ?? "0", 10) || 0;
  await setLocalValueRaw(database, "droppedPointsCount", String(prev + count));
}

/**
 * Runs a write transaction on the shared connection. The transaction is
 * serialized with all other queued writes, rolls back on failure, and retries
 * safely if another JS runtime briefly holds the SQLite write lock.
 */
export function runInDatabaseTransaction<T>(
  task: (database: SQLite.SQLiteDatabase) => Promise<T>
): Promise<T> {
  return runSerializedDatabaseTask(() =>
    retryOnDatabaseBusy(async () => {
      const database = await getDatabase();
      await database.execAsync("BEGIN IMMEDIATE;");
      try {
        const result = await task(database);
        await database.execAsync("COMMIT;");
        return result;
      } catch (error) {
        try {
          await database.execAsync("ROLLBACK;");
        } catch {
          // SQLite may already have rolled back after an interrupted write.
        }
        throw error;
      }
    })
  );
}

export interface QueuedOfflinePoint {
  id: number;
  point_id: string;
  user_id: string;
  payload: string;
  recorded_at: number;
  created_at: number;
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
}

const OFFLINE_QUEUE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS offline_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    point_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
  );
  CREATE INDEX IF NOT EXISTS offline_queue_due_idx
    ON offline_queue (user_id, next_attempt_at, recorded_at);
`;

const LOCAL_GEOFENCE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS place_cache (
    id TEXT PRIMARY KEY,
    circle_id TEXT NOT NULL,
    name TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    radius_meters REAL NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS place_cache_circle_idx
    ON place_cache (circle_id);

  CREATE TABLE IF NOT EXISTS place_state (
    user_id TEXT NOT NULL,
    place_id TEXT NOT NULL,
    is_inside INTEGER NOT NULL DEFAULT 0,
    inside_since INTEGER,
    inside_streak INTEGER NOT NULL DEFAULT 0,
    outside_since INTEGER,
    last_fix_at INTEGER,
    last_lat REAL,
    last_lng REAL,
    last_transition_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, place_id)
  );

  CREATE TABLE IF NOT EXISTS location_buffer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    accuracy REAL,
    speed REAL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS location_buffer_user_recorded_idx
    ON location_buffer (user_id, recorded_at);
  CREATE INDEX IF NOT EXISTS location_buffer_recorded_idx
    ON location_buffer (recorded_at);

  CREATE TABLE IF NOT EXISTS place_event_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_event_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    place_id TEXT NOT NULL,
    circle_id TEXT NOT NULL,
    place_name TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('arrived', 'left')),
    occurred_at INTEGER NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    accuracy REAL,
    is_pass_through INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS place_event_queue_user_idx
    ON place_event_queue (user_id, occurred_at, id);
`;

async function copyLegacyQueueRows(database: SQLite.SQLiteDatabase) {
  const legacy = await database.getAllAsync<{
    user_id: string;
    points: string;
    created_at: number;
  }>(
    "SELECT user_id, points, created_at FROM offline_queue_legacy ORDER BY created_at ASC"
  );
  const now = Date.now();
  for (const row of legacy) {
    let points: any[] = [];
    try {
      points = JSON.parse(row.points);
    } catch {
      points = [];
    }
    if (!Array.isArray(points)) continue;
    for (const point of points) {
      if (!point || typeof point.lat !== "number" || typeof point.lng !== "number") continue;
      const pointId = typeof point.pointId === "string" ? point.pointId : generateUuidV4();
      const rawMs = point.recordedAt ? Date.parse(point.recordedAt) : row.created_at;
      // Clamp future clock skew so the server's recordedAt window can't turn
      // a migrated point into a permanent validation failure.
      const recordedMs = !Number.isFinite(rawMs)
        ? row.created_at
        : Math.min(rawMs, now + 60_000);
      await database.runAsync(
        `INSERT OR IGNORE INTO offline_queue
          (point_id, user_id, payload, recorded_at, created_at, attempts, next_attempt_at)
         VALUES (?, ?, ?, ?, ?, 0, 0)`,
        [
          pointId,
          row.user_id,
          JSON.stringify({ ...point, pointId }),
          recordedMs,
          row.created_at,
        ]
      );
    }
  }
}

async function migrateLegacyQueue(database: SQLite.SQLiteDatabase) {
  const tables = await database.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('offline_queue', 'offline_queue_legacy')"
  );
  const tableNames = new Set(tables.map((t) => t.name));

  if (!tableNames.has("offline_queue")) {
    await database.execAsync(OFFLINE_QUEUE_SCHEMA);
    if (tableNames.has("offline_queue_legacy")) {
      await database.withTransactionAsync(async () => {
        await copyLegacyQueueRows(database);
        await database.execAsync("DROP TABLE offline_queue_legacy");
      });
    }
    return;
  }

  const columns = await database.getAllAsync<{ name: string }>(
    "PRAGMA table_info(offline_queue)"
  );
  if (columns.some((c) => c.name === "point_id")) {
    await database.execAsync(OFFLINE_QUEUE_SCHEMA);
    // Resume a migration interrupted after the rename on an earlier launch.
    if (tableNames.has("offline_queue_legacy")) {
      await database.withTransactionAsync(async () => {
        await copyLegacyQueueRows(database);
        await database.execAsync("DROP TABLE offline_queue_legacy");
      });
    }
    return;
  }

  // v1 stored an entire JSON batch in `points`. Convert to one durable row per
  // point inside one transaction: a kill mid-migration rolls back cleanly and
  // the next launch retries from the original table.
  await database.withTransactionAsync(async () => {
    await database.execAsync("ALTER TABLE offline_queue RENAME TO offline_queue_legacy");
    await database.execAsync(OFFLINE_QUEUE_SCHEMA);
    await copyLegacyQueueRows(database);
    await database.execAsync("DROP TABLE offline_queue_legacy");
  });
}

export async function getDatabase() {
  if (db) return db;
  if (!dbPromise) {
    dbPromise = (async () => {
      const database = await SQLite.openDatabaseAsync(DB_NAME);
      // WAL lets readers proceed during writes; busy_timeout waits for a
      // concurrent writer instead of throwing `database is locked` at once.
      await database.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
      if (Platform.OS !== "web") {
        const walReady = await retryOnDatabaseBusy(async () => {
          const row = await database.getFirstAsync<{ journal_mode: string }>(
            "PRAGMA journal_mode = WAL;"
          );
          const mode = row?.journal_mode?.toLowerCase();
          if (mode !== "wal") {
            throw new Error(`WAL mode not enabled (got ${mode ?? "unknown"})`);
          }
          return true;
        }).catch(() => false);
        if (!walReady) {
          // Keep the busy timeout but continue; SQLite can still operate in
          // rollback-journal mode if WAL is unavailable on this device.
        } else {
          await database.execAsync("PRAGMA synchronous = NORMAL;");
        }
      }
      await database.execAsync(`
        CREATE TABLE IF NOT EXISTS local_identity (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS geocode_cache (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      await migrateLegacyQueue(database);
      await database.execAsync(LOCAL_GEOFENCE_SCHEMA);
      db = database;
      return database;
    })().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function getLocalValue(key: string): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    [key]
  );
  return result.length > 0 ? result[0].value : null;
}

/** Raw local_identity write for callers already inside runSerializedDatabaseTask. */
export async function setLocalValueWithinTask(key: string, value: string | null) {
  const database = await getDatabase();
  await setLocalValueRaw(database, key, value);
}

export function setLocalValue(key: string, value: string | null): Promise<void> {
  return runSerializedDatabaseTask(() => setLocalValueWithinTask(key, value));
}

function pointIdFor(point: Record<string, any>): string {
  return typeof point.pointId === "string" && point.pointId.length > 0
    ? point.pointId
    : generateUuidV4();
}

/**
 * Durably append points to the offline queue. Every point gets a stable UUID
 * so re-enqueuing/flushing is idempotent on the server. The queue is capped per
 * user; the oldest points are dropped and counted for health reporting.
 */
export async function enqueueOfflinePoints(
  userId: string,
  points: Record<string, any>[]
): Promise<{ queued: number; dropped: number }> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    let queued = 0;
    const now = Date.now();

    for (const raw of points) {
      if (!raw || typeof raw.lat !== "number" || typeof raw.lng !== "number") continue;
      const pointId = pointIdFor(raw);
      const point: Record<string, any> = { ...raw, pointId };
      const parsed = point.recordedAt ? Date.parse(point.recordedAt) : now;
      // Clamp future clock skew to now so uploads stay inside the server's
      // recordedAt validation window.
      const recordedMs = Number.isFinite(parsed) ? Math.min(parsed, now) : now;
      const result = await runWrite(
        database,
        `INSERT OR IGNORE INTO offline_queue
          (point_id, user_id, payload, recorded_at, created_at, attempts, next_attempt_at)
         VALUES (?, ?, ?, ?, ?, 0, 0)`,
        [pointId, userId, JSON.stringify(point), recordedMs, now]
      );
      queued += result.changes ?? 0;
    }

    const countRows = await database.getAllAsync<{ count: number }>(
      "SELECT COUNT(*) as count FROM offline_queue WHERE user_id = ?",
      [userId]
    );
    const count = countRows[0]?.count ?? 0;
    let dropped = 0;
    if (count > MAX_OFFLINE_QUEUE) {
      const toDrop = count - MAX_OFFLINE_QUEUE;
      const oldest = await database.getAllAsync<{ id: number }>(
        `SELECT id FROM offline_queue WHERE user_id = ?
         ORDER BY recorded_at ASC, id ASC LIMIT ?`,
        [userId, toDrop]
      );
      for (const row of oldest) {
        const del = await runWrite(
          database,
          "DELETE FROM offline_queue WHERE id = ?",
          [row.id]
        );
        dropped += del.changes ?? 0;
      }
      if (dropped > 0) await incrementDroppedPointsRaw(database, dropped);
    }

    return { queued, dropped };
  });
}

export function incrementDroppedPoints(count: number): Promise<void> {
  if (count <= 0) return Promise.resolve();
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    await incrementDroppedPointsRaw(database, count);
  });
}

export async function getOfflineQueueCount(userId?: string): Promise<number> {
  const database = await getDatabase();
  const result = userId
    ? await database.getAllAsync<{ count: number }>(
        "SELECT COUNT(*) as count FROM offline_queue WHERE user_id = ?",
        [userId]
      )
    : await database.getAllAsync<{ count: number }>(
        "SELECT COUNT(*) as count FROM offline_queue"
      );
  return result[0]?.count ?? 0;
}

export async function getDueOfflinePoints(
  userId: string,
  limit = 100,
  now = Date.now()
): Promise<QueuedOfflinePoint[]> {
  const database = await getDatabase();
  return database.getAllAsync<QueuedOfflinePoint>(
    `SELECT * FROM offline_queue
     WHERE user_id = ? AND next_attempt_at <= ?
     ORDER BY recorded_at ASC, id ASC LIMIT ?`,
    [userId, now, limit]
  );
}

export function removeOfflineQueueItems(ids: number[]): Promise<void> {
  if (ids.length === 0) return Promise.resolve();
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    for (const id of ids) {
      await runWrite(database, "DELETE FROM offline_queue WHERE id = ?", [id]);
    }
  });
}

/**
 * Record a failed upload attempt and schedule the next timestamped retry with
 * exponential backoff + jitter: 15s, 60s, 4m, 15m (capped).
 */
export function markOfflineAttempt(
  ids: number[],
  errorMessage: string
): Promise<number> {
  if (ids.length === 0) return Promise.resolve(0);
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    let maxDelay = 0;
    for (const id of ids) {
      const rows = await database.getAllAsync<{ attempts: number }>(
        "SELECT attempts FROM offline_queue WHERE id = ?",
        [id]
      );
      const attempts = (rows[0]?.attempts ?? 0) + 1;
      const base = Math.min(15_000 * Math.pow(4, attempts - 1), 15 * 60 * 1000);
      const jitter = Math.floor(base * 0.2 * Math.random());
      const delayMs = base + jitter;
      maxDelay = Math.max(maxDelay, delayMs);
      await runWrite(
        database,
        `UPDATE offline_queue
         SET attempts = ?, next_attempt_at = ?, last_error = ?
         WHERE id = ?`,
        [attempts, Date.now() + delayMs, errorMessage.slice(0, 300), id]
      );
    }
    return maxDelay;
  });
}

export async function getDroppedPointsCount(): Promise<number> {
  return parseInt((await getLocalValue("droppedPointsCount")) ?? "0", 10) || 0;
}

export async function getCircleId(): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["circleId"]
  );
  return result.length > 0 ? result[0].value : null;
}

export function setCircleId(circleId: string | null): Promise<void> {
  return runSerializedDatabaseTask(() => setLocalValueWithinTask("circleId", circleId));
}

export async function getLastSentLocation(): Promise<{
  lat: number | null;
  lng: number | null;
  sentAt: number | null;
} | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM local_identity WHERE key IN (?, ?, ?)",
    ["lastSentLat", "lastSentLng", "lastSentAt"]
  );
  const byKey: Record<string, string> = {};
  for (const row of result) {
    byKey[row.key] = row.value;
  }
  if (!byKey["lastSentLat"] || !byKey["lastSentLng"]) return null;
  return {
    lat: parseFloat(byKey["lastSentLat"]),
    lng: parseFloat(byKey["lastSentLng"]),
    sentAt: byKey["lastSentAt"] ? parseInt(byKey["lastSentAt"], 10) : null,
  };
}

export function setLastSentLocation(
  lat: number,
  lng: number,
  sentAt: number
): Promise<void> {
  return runInDatabaseTransaction(async (database) => {
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastSentLat", String(lat)]
    );
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastSentLng", String(lng)]
    );
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastSentAt", String(sentAt)]
    );
  });
}

/** Last fix accepted into the capture/upload pipeline (regardless of send success). */
export async function getLastCapturedLocation(): Promise<{
  lat: number | null;
  lng: number | null;
  capturedAt: number | null;
} | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM local_identity WHERE key IN (?, ?, ?)",
    ["lastCapturedLat", "lastCapturedLng", "lastCapturedAt"]
  );
  const byKey: Record<string, string> = {};
  for (const row of result) byKey[row.key] = row.value;
  if (!byKey["lastCapturedLat"] || !byKey["lastCapturedLng"]) return null;
  const lat = parseFloat(byKey["lastCapturedLat"]);
  const lng = parseFloat(byKey["lastCapturedLng"]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    capturedAt: byKey["lastCapturedAt"] ? parseInt(byKey["lastCapturedAt"], 10) : null,
  };
}

export function setLastCapturedLocation(
  lat: number,
  lng: number,
  capturedAt: number
): Promise<void> {
  return runInDatabaseTransaction(async (database) => {
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastCapturedLat", String(lat)]
    );
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastCapturedLng", String(lng)]
    );
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["lastCapturedAt", String(capturedAt)]
    );
  });
}

export async function getLocationConfigVersion(): Promise<number | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["locationConfigVersion"]
  );
  return result.length > 0 ? parseInt(result[0].value, 10) : null;
}

export function setLocationConfigVersion(version: number): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("locationConfigVersion", String(version))
  );
}

/**
 * Pending circle-invite token. Set when someone opens an invite link/QR before
 * finishing sign-in (or naming), so onboarding can resume the join afterwards.
 * Stored in local_identity like the other per-device flags.
 */
export async function getPendingInviteToken(): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["pendingInviteToken"]
  );
  return result.length > 0 ? result[0].value : null;
}

export function setPendingInviteToken(token: string | null): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("pendingInviteToken", token)
  );
}

export async function getSharingPaused(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["sharingPaused"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setSharingPaused(paused: boolean): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("sharingPaused", paused ? "1" : "0")
  );
}

export async function getBatterySharingPaused(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["batterySharingPaused"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setBatterySharingPaused(paused: boolean): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("batterySharingPaused", paused ? "1" : "0")
  );
}

export async function getSpeedSharingPaused(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["speedSharingPaused"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setSpeedSharingPaused(paused: boolean): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("speedSharingPaused", paused ? "1" : "0")
  );
}

/** True when battery/speed sharing toggles have not yet synced to the server. */
export async function getMetricSharingSyncPending(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["metricSharingSyncPending"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setMetricSharingSyncPending(pending: boolean): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("metricSharingSyncPending", pending ? "1" : "0")
  );
}

/** True when this device has a local pause choice not yet confirmed by the server. */
export async function getSharingSyncPending(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["sharingSyncPending"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setSharingSyncPending(pending: boolean): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("sharingSyncPending", pending ? "1" : "0")
  );
}

/** Pending per-circle sharing overrides not yet confirmed by the server. */
export async function getPendingCircleSharing(): Promise<Record<string, boolean>> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["pendingCircleSharing"]
  );
  if (result.length === 0 || !result[0].value) return {};
  try {
    const parsed = JSON.parse(result[0].value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key && typeof value === "boolean") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function setPendingCircleSharing(
  overrides: Record<string, boolean>
): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    const keys = Object.keys(overrides);
    if (keys.length === 0) {
      await database.runAsync("DELETE FROM local_identity WHERE key = ?", [
        "pendingCircleSharing",
      ]);
      return;
    }
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["pendingCircleSharing", JSON.stringify(overrides)]
    );
  });
}

export async function getBgRationaleShown(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["bgRationaleShown"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setBgRationaleShown(): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("bgRationaleShown", "1")
  );
}

/**
 * Persisted permission-setup flags. Stored in local_identity like the other
 * per-device flags so the first-run rationale flow only shows once.
 */
export async function getPermissionSetupDone(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["permissionSetupDone"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setPermissionSetupDone(): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("permissionSetupDone", "1")
  );
}

export async function getNotificationsPrompted(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["notificationsPrompted"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setNotificationsPrompted(): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("notificationsPrompted", "1")
  );
}

export async function getBatteryPrompted(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["batteryPrompted"]
  );
  return result.length > 0 && result[0].value === "1";
}

export function setBatteryPrompted(): Promise<void> {
  return runSerializedDatabaseTask(() =>
    setLocalValueWithinTask("batteryPrompted", "1")
  );
}

export function clearLastSentLocation(): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    // Session-scoped pipeline state must not leak across accounts or app data.
    await runWrite(
      database,
      `DELETE FROM local_identity WHERE key IN
        ('lastSentLat', 'lastSentLng', 'lastSentAt',
         'lastCapturedLat', 'lastCapturedLng', 'lastCapturedAt',
         'samplingState', 'appliedSamplingMode',
         'droppedPointsCount', 'pendingDeviceHealth',
         'lastPushToken', 'lastPushProvider')`
    );
  });
}

export function clearOfflineQueueForUser(userId: string): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    await runWrite(database, "DELETE FROM offline_queue WHERE user_id = ?", [userId]);
  });
}

const GEOCODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Round coordinates to ~11 m precision so nearby lookups share a cache entry. */
export function geocodeKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export async function getCachedGeocode(key: string): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string; created_at: number }>(
    "SELECT value, created_at FROM geocode_cache WHERE key = ?",
    [key]
  );
  const row = result[0];
  if (!row) return null;
  if (Date.now() - row.created_at > GEOCODE_TTL_MS) return null;
  return row.value;
}

export function setCachedGeocode(key: string, value: string): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    await runWrite(
      database,
      "INSERT OR REPLACE INTO geocode_cache (key, value, created_at) VALUES (?, ?, ?)",
      [key, value, Date.now()]
    );
  });
}

let cachedDeviceKey: string | null = null;
let deviceKeyInFlight: Promise<string> | null = null;

function generateUuidV4(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Returns a stable device key: on Android uses `Settings.Secure.ANDROID_ID`
 * (`android:<id>`) so reinstalls/Clear Data keep the same row; falls back to
 * a per-install UUID in SQLite (`local_identity`) on other platforms.
 */
export async function getOrCreateDeviceKey(): Promise<string> {
  if (cachedDeviceKey) return cachedDeviceKey;
  if (deviceKeyInFlight) return deviceKeyInFlight;

  deviceKeyInFlight = runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    const existing = await database.getAllAsync<{ value: string }>(
      "SELECT value FROM local_identity WHERE key = ?",
      ["deviceKey"]
    );
    const existingKey =
      existing.length > 0 && existing[0].value ? existing[0].value : null;

    const hardwareKey = formatHardwareDeviceKey(
      Platform.OS,
      Platform.OS === "android" ? getAndroidId() : null
    );
    const transition = resolveDeviceKeyTransition(existingKey, hardwareKey);

    if (transition.legacyKeyToRetire) {
      await setLocalValueRaw(database, "legacyDeviceKey", transition.legacyKeyToRetire);
    }

    const finalKey = transition.nextKey ?? generateUuidV4();
    if (transition.needsPersist) {
      await setLocalValueRaw(database, "deviceKey", finalKey);
    }

    cachedDeviceKey = finalKey;
    return finalKey;
  }).finally(() => {
    deviceKeyInFlight = null;
  });

  return deviceKeyInFlight;
}

/** Wipes all local SQLite tables/state after permanent account deletion. */
export function clearAllLocalData(): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    const database = await getDatabase();
    await retryOnDatabaseBusy(() =>
      database.execAsync(
        `DELETE FROM local_identity;
         DELETE FROM offline_queue;
         DELETE FROM geocode_cache;
         DELETE FROM place_cache;
         DELETE FROM place_state;
         DELETE FROM location_buffer;
         DELETE FROM place_event_queue;`
      )
    );
    cachedDeviceKey = null;
    deviceKeyInFlight = null;
  });
}
