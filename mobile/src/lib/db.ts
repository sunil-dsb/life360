import * as SQLite from "expo-sqlite";

const DB_NAME = "safecordon_v1.db";
const MAX_OFFLINE_QUEUE_ROWS = 100;
const MAX_OFFLINE_ROW_BYTES = 65_536;

let db: SQLite.SQLiteDatabase | null = null;
let dbInitPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function pruneOfflineQueueRows(
  database: SQLite.SQLiteDatabase,
  maxRows: number = MAX_OFFLINE_QUEUE_ROWS,
) {
  await database.runAsync(
    "DELETE FROM offline_queue WHERE LENGTH(points) > ?",
    [MAX_OFFLINE_ROW_BYTES],
  );
  await database.runAsync(
    "DELETE FROM offline_queue WHERE id NOT IN (SELECT id FROM offline_queue ORDER BY created_at DESC, id DESC LIMIT ?)",
    [maxRows],
  );
}

export async function getDatabase() {
  if (db) return db;
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      const opened = await SQLite.openDatabaseAsync(DB_NAME);
      await opened.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS local_identity (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS offline_queue (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          points TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS geocode_cache (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
      // Heal any bloated backlog already on disk before reading into JS/JVM heap.
      await pruneOfflineQueueRows(opened).catch(() => undefined);
      db = opened;
      return opened;
    })().finally(() => {
      dbInitPromise = null;
    });
  }
  return dbInitPromise;
}

export async function enqueueOfflinePoints(userId: string, points: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT INTO offline_queue (user_id, points, created_at) VALUES (?, ?, ?)",
    [userId, points, Date.now()]
  );
  await pruneOfflineQueueRows(database).catch(() => undefined);
}

export async function getOfflineQueue(limit = 20) {
  const database = await getDatabase();
  return database.getAllAsync<{
    id: number;
    user_id: string;
    points: string;
    created_at: number;
  }>(
    "SELECT id, user_id, points, created_at FROM offline_queue ORDER BY created_at ASC, id ASC LIMIT ?",
    [limit]
  );
}

export async function removeOfflineQueueItem(id: number) {
  const database = await getDatabase();
  await database.runAsync("DELETE FROM offline_queue WHERE id = ?", [id]);
}

export async function removeOfflineQueueItems(ids: number[]) {
  if (ids.length === 0) return;
  const database = await getDatabase();
  const placeholders = ids.map(() => "?").join(", ");
  await database.runAsync(
    `DELETE FROM offline_queue WHERE id IN (${placeholders})`,
    ids
  );
}

export async function getOfflineQueueCount(): Promise<number> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM offline_queue"
  );
  return result[0]?.count ?? 0;
}

export async function getCircleId(): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["circleId"]
  );
  return result.length > 0 ? result[0].value : null;
}

export async function setCircleId(circleId: string | null) {
  const database = await getDatabase();
  if (!circleId) {
    await database.runAsync("DELETE FROM local_identity WHERE key = ?", ["circleId"]);
    return;
  }
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["circleId", circleId]
  );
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

export async function setLastSentLocation(lat: number, lng: number, sentAt: number) {
  const database = await getDatabase();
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
}

export async function getLocationConfigVersion(): Promise<number | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["locationConfigVersion"]
  );
  return result.length > 0 ? parseInt(result[0].value, 10) : null;
}

export async function setLocationConfigVersion(version: number) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["locationConfigVersion", String(version)]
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

export async function setPendingInviteToken(token: string | null) {
  const database = await getDatabase();
  if (!token) {
    await database.runAsync("DELETE FROM local_identity WHERE key = ?", ["pendingInviteToken"]);
    return;
  }
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["pendingInviteToken", token]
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

export async function setSharingPaused(paused: boolean) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["sharingPaused", paused ? "1" : "0"]
  );
}

export async function getBgRationaleShown(): Promise<boolean> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ value: string }>(
    "SELECT value FROM local_identity WHERE key = ?",
    ["bgRationaleShown"]
  );
  return result.length > 0 && result[0].value === "1";
}

export async function setBgRationaleShown() {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["bgRationaleShown", "1"]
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

export async function setPermissionSetupDone() {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["permissionSetupDone", "1"]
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

export async function setNotificationsPrompted() {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["notificationsPrompted", "1"]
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

export async function setBatteryPrompted() {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
    ["batteryPrompted", "1"]
  );
}

export async function clearLastSentLocation() {
  const database = await getDatabase();
  await database.runAsync(
    "DELETE FROM local_identity WHERE key IN (?, ?, ?)",
    ["lastSentLat", "lastSentLng", "lastSentAt"]
  );
}

export async function clearOfflineQueueForUser(userId: string) {
  const database = await getDatabase();
  await database.runAsync("DELETE FROM offline_queue WHERE user_id = ?", [userId]);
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

export async function setCachedGeocode(key: string, value: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO geocode_cache (key, value, created_at) VALUES (?, ?, ?)",
    [key, value, Date.now()]
  );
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

/** Returns a stable per-install device UUID stored in SQLite (`local_identity`). */
export async function getOrCreateDeviceKey(): Promise<string> {
  if (cachedDeviceKey) return cachedDeviceKey;
  if (deviceKeyInFlight) return deviceKeyInFlight;

  deviceKeyInFlight = (async () => {
    const database = await getDatabase();
    const existing = await database.getAllAsync<{ value: string }>(
      "SELECT value FROM local_identity WHERE key = ?",
      ["deviceKey"]
    );
    if (existing.length > 0 && existing[0].value) {
      cachedDeviceKey = existing[0].value;
      return cachedDeviceKey;
    }
    const created = generateUuidV4();
    await database.runAsync(
      "INSERT OR REPLACE INTO local_identity (key, value) VALUES (?, ?)",
      ["deviceKey", created]
    );
    cachedDeviceKey = created;
    return created;
  })().finally(() => {
    deviceKeyInFlight = null;
  });

  return deviceKeyInFlight;
}
