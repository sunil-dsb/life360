import * as SQLite from "expo-sqlite";

const DB_NAME = "life360.db";

let db: SQLite.SQLiteDatabase | null = null;

export async function getDatabase() {
  if (!db) {
    db = await SQLite.openDatabaseAsync(DB_NAME);
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS device_identity (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS offline_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        points TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS geocode_cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }
  return db;
}

function generateDeviceId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
    /[xy]/g,
    (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    }
  );
}

export async function generateAndSetDeviceId(): Promise<string> {
  const deviceId = generateDeviceId();
  await setDeviceId(deviceId);
  return deviceId;
}

export async function getDeviceId(): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM device_identity WHERE key = ?",
    ["deviceId"]
  );
  return result.length > 0 ? result[0].value : null;
}

export async function setDeviceId(deviceId: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["deviceId", deviceId]
  );
}

export async function getDisplayName(): Promise<string | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM device_identity WHERE key = ?",
    ["displayName"]
  );
  return result.length > 0 ? result[0].value : null;
}

export async function setDisplayName(displayName: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["displayName", displayName]
  );
}

export async function enqueueOfflinePoints(deviceId: string, points: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT INTO offline_queue (device_id, points, created_at) VALUES (?, ?, ?)",
    [deviceId, points, Date.now()]
  );
}

export async function getOfflineQueue() {
  const database = await getDatabase();
  return database.getAllAsync<{
    id: number;
    device_id: string;
    points: string;
    created_at: number;
  }>("SELECT * FROM offline_queue ORDER BY created_at ASC");
}

export async function removeOfflineQueueItem(id: number) {
  const database = await getDatabase();
  await database.runAsync("DELETE FROM offline_queue WHERE id = ?", [id]);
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
    "SELECT value FROM device_identity WHERE key = ?",
    ["circleId"]
  );
  return result.length > 0 ? result[0].value : null;
}

export async function getLastSentLocation(): Promise<{
  lat: number | null;
  lng: number | null;
  sentAt: number | null;
} | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM device_identity WHERE key IN (?, ?, ?)",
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
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["lastSentLat", String(lat)]
  );
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["lastSentLng", String(lng)]
  );
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["lastSentAt", String(sentAt)]
  );
}

export async function getLocationConfigVersion(): Promise<number | null> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM device_identity WHERE key = ?",
    ["locationConfigVersion"]
  );
  return result.length > 0 ? parseInt(result[0].value, 10) : null;
}

export async function setLocationConfigVersion(version: number) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["locationConfigVersion", String(version)]
  );
}

export async function setCircleId(circleId: string) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    ["circleId", circleId]
  );
}

export async function getUserCircles(): Promise<Array<{ id: string; name: string; inviteCode: string }>> {
  const database = await getDatabase();
  const result = await database.getAllAsync<{ key: string; value: string }>(
    "SELECT value FROM device_identity WHERE key LIKE ?",
    ["circle_%"]
  );
  return result.map((r) => {
    try {
      return JSON.parse(r.value);
    } catch {
      return null;
    }
  }).filter(Boolean) as Array<{ id: string; name: string; inviteCode: string }>;
}

export async function saveUserCircle(circle: { id: string; name: string; inviteCode: string }) {
  const database = await getDatabase();
  await database.runAsync(
    "INSERT OR REPLACE INTO device_identity (key, value) VALUES (?, ?)",
    [`circle_${circle.id}`, JSON.stringify(circle)]
  );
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
