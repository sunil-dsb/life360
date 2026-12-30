import type {
  CrashEvent,
  Location,
  MotionChangeEvent,
} from "@dc-bgeo/react-native-background-geolocation";

import {
  getLocalValue,
  getSharingPaused,
  runSerializedDatabaseTask,
  setLocalValueWithinTask,
} from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import { BGEO_SHADOW_LOCATION_SAMPLE_MIN_INTERVAL_MS } from "../config";

/**
 * Local-only shadow log for Stage 1A.
 *
 * Candidates are persisted in the same kv store lib/db.ts uses for per-device
 * flags (`local_identity`), serialized through runSerializedDatabaseTask so
 * the read-modify-write cannot race two events. Crash candidates and sampled
 * fixes/motion changes live under separate capped keys so a chatty location
 * stream can never evict a crash candidate.
 *
 * Crash candidates are additionally flushed best-effort to
 * `crash_detection_logs` (migration 0031, insert-own RLS) and removed from
 * the local queue only after the server acknowledges them. If that table is
 * not deployed yet, or the device is offline / signed out / sharing-paused,
 * candidates simply stay queued locally — flushing never throws.
 */

const CRASH_CANDIDATES_KEY = "bgeoShadowCrashCandidates";
const LOCATION_SAMPLES_KEY = "bgeoShadowLocationSamples";

export const MAX_BGEO_SHADOW_CRASH_CANDIDATES = 200;
export const MAX_BGEO_SHADOW_LOCATION_SAMPLES = 200;

export interface BgeoCrashCandidate {
  id: string;
  kind: "crash";
  recordedAt: string;
  peakG: number;
  impactDurationMs: number;
  preImpactSpeedMps: number;
  lat: number | null;
  lng: number | null;
  source: "js" | "headless";
}

export interface BgeoLocationSample {
  id: string;
  kind: "location";
  recordedAt: string;
  lat: number;
  lng: number;
  speedMps: number | null;
  accuracyM: number | null;
  isMoving: boolean | null;
}

export interface BgeoMotionSample {
  id: string;
  kind: "motionchange";
  recordedAt: string;
  isMoving: boolean;
  lat: number | null;
  lng: number | null;
}

export type BgeoShadowEntry =
  | BgeoCrashCandidate
  | BgeoLocationSample
  | BgeoMotionSample;

function newCandidateId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Android reports -1 for unknown speed/accuracy; only keep plausible values
 * so shadow comparisons are not skewed by sentinel readings.
 */
function plausibleOrNull(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function coordsOrNull(location: Location | null | undefined): {
  lat: number | null;
  lng: number | null;
} {
  const coords = location?.coords;
  if (
    !coords ||
    !Number.isFinite(coords.latitude) ||
    !Number.isFinite(coords.longitude)
  ) {
    return { lat: null, lng: null };
  }
  return { lat: coords.latitude, lng: coords.longitude };
}

async function appendEntry(
  key: string,
  entry: BgeoShadowEntry,
  maxEntries: number
): Promise<boolean> {
  try {
    await runSerializedDatabaseTask(async () => {
      const raw = await getLocalValue(key);
      let entries: BgeoShadowEntry[] = [];
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) entries = parsed as BgeoShadowEntry[];
        } catch {
          entries = [];
        }
      }
      entries.push(entry);
      if (entries.length > maxEntries) {
        entries = entries.slice(entries.length - maxEntries);
      }
      await setLocalValueWithinTask(key, JSON.stringify(entries));
    });
    return true;
  } catch (e) {
    console.warn(
      "[BGEO-SHADOW] persist failed:",
      e instanceof Error ? e.message : e
    );
    return false;
  }
}

async function readEntries<T extends BgeoShadowEntry>(key: string): Promise<T[]> {
  try {
    const raw = await getLocalValue(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Persist one crash candidate locally, then best-effort flush the queue.
 * Never alerts and never throws: a failed flush leaves the candidate queued.
 */
export async function recordBgeoCrashCandidate(
  event: CrashEvent,
  source: "js" | "headless" = "js"
): Promise<boolean> {
  const recordedAt =
    typeof event.timestamp === "string" &&
    Number.isFinite(Date.parse(event.timestamp))
      ? event.timestamp
      : new Date().toISOString();
  const { lat, lng } = coordsOrNull(event.location);
  const persisted = await appendEntry(
    CRASH_CANDIDATES_KEY,
    {
      id: newCandidateId(),
      kind: "crash",
      recordedAt,
      peakG: event.peakG,
      impactDurationMs: event.impactDurationMs,
      preImpactSpeedMps: event.preImpactSpeedMps,
      lat,
      lng,
      source,
    },
    MAX_BGEO_SHADOW_CRASH_CANDIDATES
  );
  if (persisted) {
    void flushBgeoShadowCrashCandidates().catch(() => undefined);
  }
  return persisted;
}

let lastLocationSampleAtMs: number | null = null;

/**
 * Persist a thinned sample of BGeo fixes for side-by-side comparison with the
 * expo-location stream. Resolves false when throttled, malformed, or the
 * write failed — callers must not treat a fix as served location.
 */
export function recordBgeoLocationSample(location: Location): Promise<boolean> {
  const coords = location?.coords;
  if (
    !coords ||
    !Number.isFinite(coords.latitude) ||
    !Number.isFinite(coords.longitude)
  ) {
    return Promise.resolve(false);
  }

  const now = Date.now();
  if (
    lastLocationSampleAtMs !== null &&
    now - lastLocationSampleAtMs < BGEO_SHADOW_LOCATION_SAMPLE_MIN_INTERVAL_MS
  ) {
    return Promise.resolve(false);
  }
  // Throttle on attempt, not on success, so a failing DB cannot turn every
  // raw fix into a write retry.
  lastLocationSampleAtMs = now;

  const recordedAt =
    typeof location.timestamp === "string" &&
    Number.isFinite(Date.parse(location.timestamp))
      ? location.timestamp
      : new Date(now).toISOString();

  return appendEntry(
    LOCATION_SAMPLES_KEY,
    {
      id: newCandidateId(),
      kind: "location",
      recordedAt,
      lat: coords.latitude,
      lng: coords.longitude,
      speedMps: plausibleOrNull(coords.speed),
      accuracyM: plausibleOrNull(coords.accuracy),
      isMoving: location.is_moving ?? null,
    },
    MAX_BGEO_SHADOW_LOCATION_SAMPLES
  );
}

/** Persist one motion transition (rare, and useful shadow context). */
export function recordBgeoMotionSample(
  event: MotionChangeEvent
): Promise<boolean> {
  const { lat, lng } = coordsOrNull(event.location);
  return appendEntry(
    LOCATION_SAMPLES_KEY,
    {
      id: newCandidateId(),
      kind: "motionchange",
      recordedAt: new Date().toISOString(),
      isMoving: Boolean(event.isMoving),
      lat,
      lng,
    },
    MAX_BGEO_SHADOW_LOCATION_SAMPLES
  );
}

export function getBgeoShadowCrashCandidates(
  limit: number = MAX_BGEO_SHADOW_CRASH_CANDIDATES
): Promise<BgeoCrashCandidate[]> {
  return readEntries<BgeoCrashCandidate>(CRASH_CANDIDATES_KEY).then((entries) =>
    entries.slice(-Math.max(0, limit))
  );
}

export function getBgeoShadowLocationSamples(
  limit: number = MAX_BGEO_SHADOW_LOCATION_SAMPLES
): Promise<(BgeoLocationSample | BgeoMotionSample)[]> {
  return readEntries<BgeoLocationSample | BgeoMotionSample>(
    LOCATION_SAMPLES_KEY
  ).then((entries) => entries.slice(-Math.max(0, limit)));
}

export function clearBgeoShadowLog(): Promise<void> {
  return runSerializedDatabaseTask(async () => {
    await setLocalValueWithinTask(CRASH_CANDIDATES_KEY, null);
    await setLocalValueWithinTask(LOCATION_SAMPLES_KEY, null);
  });
}

async function removeCrashCandidatesById(ids: Set<string>): Promise<void> {
  await runSerializedDatabaseTask(async () => {
    const raw = await getLocalValue(CRASH_CANDIDATES_KEY);
    if (!raw) return;
    let entries: BgeoCrashCandidate[] = [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) entries = parsed as BgeoCrashCandidate[];
    } catch {
      return;
    }
    const remaining = entries.filter((entry) => !ids.has(entry.id));
    await setLocalValueWithinTask(
      CRASH_CANDIDATES_KEY,
      remaining.length > 0 ? JSON.stringify(remaining) : null
    );
  });
}

async function flushCrashCandidatesOnce(): Promise<{
  sent: number;
  remaining: number;
}> {
  const candidates = await getBgeoShadowCrashCandidates().catch(() => []);
  if (candidates.length === 0) return { sent: 0, remaining: 0 };

  try {
    // Nothing leaves the device while sharing is paused (fail closed).
    const paused = await getSharingPaused().catch(() => true);
    if (paused) return { sent: 0, remaining: candidates.length };

    const userId = await getCurrentUserId().catch(() => null);
    if (!userId) return { sent: 0, remaining: candidates.length };

    const { error } = await supabase.from("crash_detection_logs").insert(
      candidates.map((candidate) => ({
        user_id: userId,
        peak_g: candidate.peakG,
        impact_duration_ms: Math.round(candidate.impactDurationMs),
        pre_impact_speed_mps: candidate.preImpactSpeedMps,
        lat: candidate.lat,
        lng: candidate.lng,
        created_at: candidate.recordedAt,
      }))
    );
    if (error) {
      // Table not deployed yet, offline, RLS, … — keep everything queued.
      console.warn(
        "[BGEO-SHADOW] crash candidate flush deferred:",
        error.message
      );
      return { sent: 0, remaining: candidates.length };
    }

    await removeCrashCandidatesById(new Set(candidates.map((c) => c.id)));
    const remaining = await getBgeoShadowCrashCandidates().catch(() => []);
    return { sent: candidates.length, remaining: remaining.length };
  } catch (e) {
    console.warn(
      "[BGEO-SHADOW] crash candidate flush failed:",
      e instanceof Error ? e.message : e
    );
    return { sent: 0, remaining: candidates.length };
  }
}

let flushPromise: Promise<{ sent: number; remaining: number }> | null = null;

/**
 * Best-effort upload of queued crash candidates to `crash_detection_logs`
 * (migration 0031). Serialized through one in-flight promise so concurrent
 * triggers cannot double-insert the same snapshot. Rows leave the local
 * queue only after a successful insert; at-least-once delivery is fine for
 * shadow logs (a kill between insert and local clear may duplicate a row).
 */
export function flushBgeoShadowCrashCandidates(): Promise<{
  sent: number;
  remaining: number;
}> {
  if (flushPromise) return flushPromise;
  flushPromise = flushCrashCandidatesOnce().finally(() => {
    flushPromise = null;
  });
  return flushPromise;
}
