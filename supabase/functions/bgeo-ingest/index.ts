// SafeCordon BGeo native-upload ingest (Stage 1B; Dev flag only for now).
//
// Accepts Background Geolocation native batches, verifies the caller's
// credential (backend-minted ingest token, or Supabase user JWT as
// fallback), derives the user id FROM THE TOKEN ONLY (any user id in the
// payload is ignored), dedupes by BGeo location uuid, and writes the same
// tables the existing ingest_location_batch RPC writes:
//   public.location_history  (throttled: at most one row per 30s per user,
//                             matching the old 30s moving upload cadence)
//   public.live_locations    (newest stored point, only if not older than stored)
//
// Returns 200 with { received, inserted, duplicates, invalid, throttled } once every
// point is accounted for (inserted, already-seen, or individually invalid),
// so the BGeo engine clears its queue. Non-2xx is reserved for auth failure
// (401), malformed top-level body (400), and server/DB failure before any
// row is claimed (500, engine retries the batch).
//
// Deploy (Dashboard or CLI):
//   supabase functions deploy bgeo-ingest
// IMPORTANT: deploy with gateway JWT verification OFF for this function.
// Caller credentials are verified inside this function (Supabase user JWT
// via getUser, or a backend-minted ingest token — see verifyIngestToken);
// gateway verification would reject ingest tokens, which are not Auth JWTs.
//
// Mobile config note (Stage 1B): the BGeo uploader sends
//   Authorization: Bearer <ingest token | user access token (fallback)>
//   apikey: <anon/publishable key>
// The engine is deliberately given NO refresh token — JS owns session
// refresh (a native refresher races it over the rotating refresh token
// and revokes the session; verified on emulator).
//
// Supabase automatically provides SUPABASE_URL and the service-role/secret
// key to Edge Functions. The service-role key is only used AFTER the caller
// JWT has been validated, mirroring delete-account.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirror ingest_location_batch (migrations 0007/0018) bounds, applied
// per-point here instead of rejecting the whole batch.
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 31 * 24 * 60 * 60 * 1000;

// Storage throttle (agreed cadence, same as the old pipeline's moving write
// interval): BGeo collects a fix per 10 m on-device, but the server stores
// at most one point per user per 30s window (by recorded_at). Points inside
// the window are claimed as seen and dropped, so retries stay cheap and the
// stored trail cadence matches the pre-BGeo history shape.
const HISTORY_THROTTLE_MS = 30_000;

// Active Live Link fast-pin lane: when a user has an active expiring live link,
// update public.live_locations up to every 5s from accurate fixes without
// adding extra rows to public.location_history.
const LIVE_LINK_FAST_PIN_MIN_INTERVAL_MS = 5_000;
const LIVE_LINK_STATIC_HEARTBEAT_MS = 60_000;
const LIVE_LINK_STATIC_DRIFT_METERS = 10;
const LIVE_LINK_MAX_REALISTIC_SPEED_MPS = 60; // ~216 km/h outlier guard
const LIVE_LINK_POOR_ACCURACY_METERS = 100;
const LIVE_LINK_SHARP_ACCURACY_METERS = 25;
const LIVE_LINK_SHARP_HOLD_MS = 120_000;

type StoredLivePin = {
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  recordedAtMs: number;
};

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function selectLivePinCandidate(
  points: NormalizedPoint[],
  stored: StoredLivePin | null,
  fastLane: boolean,
): NormalizedPoint | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.recordedAtMs - b.recordedAtMs);

  if (!fastLane) {
    const newest = sorted[sorted.length - 1];
    if (
      stored &&
      Number.isFinite(stored.recordedAtMs) &&
      newest.recordedAtMs < stored.recordedAtMs
    ) {
      return null;
    }
    return newest;
  }

  let current = stored;
  let chosen: NormalizedPoint | null = null;

  for (const pt of sorted) {
    if (
      current &&
      Number.isFinite(current.recordedAtMs) &&
      pt.recordedAtMs < current.recordedAtMs
    ) {
      continue;
    }

    if (
      !current ||
      !Number.isFinite(current.recordedAtMs) ||
      current.lat === null ||
      current.lng === null
    ) {
      chosen = pt;
      current = {
        lat: pt.lat,
        lng: pt.lng,
        accuracyMeters: pt.accuracyMeters,
        recordedAtMs: pt.recordedAtMs,
      };
      continue;
    }

    const elapsedMs = pt.recordedAtMs - current.recordedAtMs;
    const distanceM = haversineMeters(current.lat, current.lng, pt.lat, pt.lng);
    const storedAcc = current.accuracyMeters;
    const nextAcc = pt.accuracyMeters;

    // Ignore noisy cell-tower fixes replacing a recent sharp GPS pin.
    if (
      nextAcc !== null &&
      nextAcc > LIVE_LINK_POOR_ACCURACY_METERS &&
      storedAcc !== null &&
      storedAcc <= LIVE_LINK_SHARP_ACCURACY_METERS &&
      elapsedMs < LIVE_LINK_SHARP_HOLD_MS
    ) {
      continue;
    }

    // Reject impossible teleport jumps (GPS outlier guard).
    if (elapsedMs > 0 && elapsedMs <= 60_000) {
      const impliedSpeedMps = distanceM / (elapsedMs / 1000);
      if (
        impliedSpeedMps > LIVE_LINK_MAX_REALISTIC_SPEED_MPS &&
        ((nextAcc !== null && nextAcc > 30) ||
          (storedAcc !== null && storedAcc <= LIVE_LINK_SHARP_ACCURACY_METERS))
      ) {
        continue;
      }
    }

    // Keep stationary pins rock-steady (ignore <10m drift until 60s heartbeat).
    const appearsStationary = pt.speedMps === null || pt.speedMps < 0.8;
    if (
      appearsStationary &&
      distanceM < LIVE_LINK_STATIC_DRIFT_METERS &&
      elapsedMs < LIVE_LINK_STATIC_HEARTBEAT_MS
    ) {
      continue;
    }

    const significantlySharper =
      storedAcc !== null &&
      storedAcc > 50 &&
      nextAcc !== null &&
      nextAcc < storedAcc * 0.6;

    if (elapsedMs < LIVE_LINK_FAST_PIN_MIN_INTERVAL_MS && !significantlySharper) {
      continue;
    }

    chosen = pt;
    current = {
      lat: pt.lat,
      lng: pt.lng,
      accuracyMeters: pt.accuracyMeters,
      recordedAtMs: pt.recordedAtMs,
    };
  }

  return chosen;
}

type NormalizedPoint = {
  bgeoUuid: string;
  clientPointId: string;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean | null;
  accuracyMeters: number | null;
  speedMps: number | null;
  recordedAt: string;
  recordedAtMs: number;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function env(name: string): string | null {
  const value = Deno.env.get(name);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function resolveServiceKey(): string {
  const direct = env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY");
  if (direct) return direct;

  const keysRaw = env("SUPABASE_SECRET_KEYS");
  if (keysRaw) {
    try {
      const parsed = JSON.parse(keysRaw);
      if (typeof parsed === "string" && parsed) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (typeof record.default === "string" && record.default) {
          return record.default;
        }
        for (const value of Object.values(record)) {
          if (typeof value === "string" && value) return value;
        }
      }
    } catch {
      // Fall through to the configuration error below.
    }
  }

  throw new Error("Supabase service role/secret key is not configured");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function boolOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** BGeo sends an array, {"location":[...]} (its native HTTP shape), or a
 * single location object. "locations" is accepted defensively. */
function extractItems(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return null;
  if (Array.isArray(record.location)) return record.location;
  if (Array.isArray(record.locations)) return record.locations;
  if (record.coords || record.uuid || record.timestamp) return [record];
  return null;
}

function parseTimestampMs(value: unknown): number | null {
  const numeric = num(value);
  if (numeric !== null && numeric > 0) {
    // Epoch seconds (~1.7e9) vs milliseconds (~1.7e12).
    return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizePoint(raw: unknown, nowMs: number): NormalizedPoint | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const coords = asRecord(rec.coords) ?? {};

  const lat = num(coords.latitude) ?? num(rec.latitude) ?? num(rec.lat);
  const lng = num(coords.longitude) ?? num(rec.longitude) ?? num(rec.lng);
  if (
    lat === null ||
    lng === null ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  // BGeo always sends uuid; synthesize one if absent so the point is kept
  // (a retry after a lost response could then duplicate it -- accepted-risk
  // fallback for a case the real engine does not produce).
  const uuidRaw =
    typeof rec.uuid === "string" && rec.uuid.trim()
      ? rec.uuid.trim()
      : crypto.randomUUID();
  // client_point_id is a uuid column: reuse the BGeo uuid when parseable so
  // location_history dedupes on (user_id, client_point_id) independently of
  // the bgeo_ingest_seen ledger.
  const clientPointId = UUID_RE.test(uuidRaw)
    ? uuidRaw.toLowerCase()
    : crypto.randomUUID();

  const recordedAtMs = parseTimestampMs(rec.timestamp) ?? nowMs;
  if (
    recordedAtMs > nowMs + MAX_FUTURE_SKEW_MS ||
    recordedAtMs < nowMs - MAX_AGE_MS
  ) {
    return null;
  }

  // BGeo battery.level is a 0..1 fraction; tolerate 0..100 defensively.
  const battery = asRecord(rec.battery) ?? {};
  const level = num(battery.level);
  let batteryLevel: number | null = null;
  if (level !== null) {
    if (level >= 0 && level <= 1) batteryLevel = Math.round(level * 100);
    else if (level > 1 && level <= 100) batteryLevel = Math.round(level);
  }
  const isCharging =
    boolOrNull(battery.is_charging) ??
    boolOrNull(battery.isCharging) ??
    boolOrNull(rec.is_charging) ??
    boolOrNull(rec.isCharging);

  // Mirror the RPC: BGeo uses -1 for invalid speed and 0 accuracy is bogus,
  // so out-of-range values become null rather than failing the point.
  const speed = num(coords.speed);
  const speedMps = speed !== null && speed >= 0 && speed < 200 ? speed : null;
  const accuracy = num(coords.accuracy);
  const accuracyMeters =
    accuracy !== null && accuracy >= 0 && accuracy < 10000 ? accuracy : null;

  // heading, altitude, is_moving, odometer and extras have no columns in
  // location_history/live_locations today and are intentionally dropped.
  return {
    bgeoUuid: uuidRaw,
    clientPointId,
    lat,
    lng,
    batteryLevel,
    isCharging,
    accuracyMeters,
    speedMps,
    recordedAt: new Date(recordedAtMs).toISOString(),
    recordedAtMs,
  };
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Routing-only payload peek (signature NOT trusted here) to pick the auth path. */
function decodeJwtPayloadUnsafe(
  token: string,
): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(parts[1]));
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const textEncoder = new TextEncoder();

/**
 * Verify a backend-minted ingest token (minted by bgeo-token, HMAC-SHA256
 * keyed with the service-role key so the secret never leaves the server).
 * Returns the user id (sub) when the signature verifies, the `kind` claim
 * matches this endpoint, and the token is unexpired; otherwise null.
 */
async function verifyIngestToken(
  token: string,
  secret: string,
): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      textEncoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(parts[2]),
      textEncoder.encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return null;
    const payload = decodeJwtPayloadUnsafe(token);
    if (!payload || payload.kind !== "bgeo-ingest-v1") return null;
    const sub = payload.sub;
    const exp = payload.exp;
    if (typeof sub !== "string" || !sub) return null;
    if (typeof exp !== "number" || exp * 1000 <= Date.now()) return null;
    return sub;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return jsonResponse({ error: "Please sign in again." }, 401);
  }
  const token = authHeader.slice("bearer ".length).trim();
  if (!token) {
    return jsonResponse({ error: "Please sign in again." }, 401);
  }

  let url: string;
  let serviceKey: string;
  try {
    url = env("SUPABASE_URL") ?? "";
    if (!url) throw new Error("SUPABASE_URL is not set");
    url = url.replace(/\/+$/, "");
    serviceKey = resolveServiceKey();
  } catch (e) {
    console.error("BGeo ingest configuration error:", e);
    return jsonResponse({ error: "Ingest is not configured." }, 500);
  }

  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // User identity comes from a validated credential only -- never the
    // payload. Two credential types are accepted:
    // 1) backend-minted ingest token (normal BGeo uploader path; routed by
    //    an unverified payload peek, but only trusted after HMAC + kind +
    //    expiry verification inside verifyIngestToken), and
    // 2) ordinary Supabase user JWT (fallback while bgeo-token rolls out).
    let userId: string | null = null;
    const peeked = decodeJwtPayloadUnsafe(token);
    if (peeked?.kind === "bgeo-ingest-v1") {
      userId = await verifyIngestToken(token, serviceKey);
    } else {
      const { data: userData, error: userError } = await admin.auth.getUser(
        token,
      );
      if (!userError && userData?.user?.id) {
        userId = userData.user.id;
      }
    }
    if (!userId) {
      return jsonResponse({ error: "Please sign in again." }, 401);
    }

    // Privacy gate (Stage 1B): never persist locations for an account that
    // has sharing switched off. 403 (not 200) so the post-pause state is
    // visible in logs; the engine keeps the batch queued and delivers it
    // after sharing resumes, by which time the points are pre-pause
    // recordings only (the app stops the engine the instant sharing pauses,
    // so no during-pause points exist). A missing profile row is allowed
    // (matches the clients' `sharing_enabled === false` checks); only an
    // explicit false blocks.
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("sharing_enabled")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) {
      console.error("BGeo ingest profile lookup failed:", profileError.message);
      return jsonResponse({ error: "Ingest failed. Please retry." }, 500);
    }
    if (profile?.sharing_enabled === false) {
      console.log(`bgeo-ingest user=${userId} rejected: sharing paused`);
      return jsonResponse({ error: "Sharing is paused." }, 403);
    }

    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON." }, 400);
    }
    const items = extractItems(payload);
    if (!items) {
      return jsonResponse(
        { error: "Expected a location array or a single location." },
        400,
      );
    }

    const nowMs = Date.now();
    const received = items.length;
    let invalid = 0;
    const candidates: NormalizedPoint[] = [];
    const seenInBatch = new Set<string>();
    for (const item of items) {
      const point = normalizePoint(item, nowMs);
      if (!point) {
        invalid += 1;
        continue;
      }
      if (seenInBatch.has(point.bgeoUuid)) continue; // counted as duplicate below
      seenInBatch.add(point.bgeoUuid);
      candidates.push(point);
    }

    const summary = (inserted: number, throttled = 0) => ({
      received,
      inserted,
      duplicates: Math.max(0, received - inserted - invalid - throttled),
      invalid,
      throttled,
    });

    if (candidates.length === 0) {
      return jsonResponse(summary(0));
    }

    // Last stored point for the throttle window, read before claiming so a
    // lookup failure can still fail cleanly (500, engine retries the batch
    // with nothing claimed yet).
    const { data: lastStored, error: lastStoredError } = await admin
      .from("location_history")
      .select("recorded_at")
      .eq("user_id", userId)
      .order("recorded_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastStoredError) {
      console.error(
        "BGeo ingest throttle lookup failed:",
        lastStoredError.message,
      );
      return jsonResponse({ error: "Ingest failed. Please retry." }, 500);
    }
    const lastStoredMs = lastStored?.recorded_at
      ? Date.parse(lastStored.recorded_at as string)
      : NaN;

    // Claim uuids first: rows that are actually inserted into the ledger are
    // the not-yet-seen points. Anything already there (retry, or another
    // user replaying the uuid) is a duplicate and is skipped. Nothing has
    // been written to the location tables yet, so a failure after this point
    // can safely roll the claims back and ask the engine to retry (500).
    const { data: claimed, error: claimError } = await admin
      .from("bgeo_ingest_seen")
      .upsert(
        candidates.map((p) => ({ uuid: p.bgeoUuid, user_id: userId })),
        { onConflict: "uuid", ignoreDuplicates: true },
      )
      .select("uuid");
    if (claimError) {
      console.error("BGeo ingest dedupe claim failed:", claimError.message);
      return jsonResponse({ error: "Ingest failed. Please retry." }, 500);
    }
    const claimedUuids = new Set(
      ((claimed ?? []) as { uuid: string }[]).map((row) => row.uuid),
    );
    const fresh = candidates.filter((p) => claimedUuids.has(p.bgeoUuid));

    // Storage throttle: keep a point only when it is at least
    // HISTORY_THROTTLE_MS after the previously kept point, in recorded_at
    // order (so an offline backlog replays throttled by recording time, not
    // arrival time). Throttled points stay claimed as seen — they are
    // intentionally dropped, and a retry must not reprocess them.
    const freshSorted = [...fresh].sort(
      (a, b) => a.recordedAtMs - b.recordedAtMs,
    );
    let lastKeptMs: number | null = Number.isFinite(lastStoredMs)
      ? lastStoredMs
      : null;
    const kept: NormalizedPoint[] = [];
    for (const point of freshSorted) {
      if (
        lastKeptMs !== null &&
        point.recordedAtMs - lastKeptMs < HISTORY_THROTTLE_MS
      ) {
        continue;
      }
      kept.push(point);
      lastKeptMs = point.recordedAtMs;
    }
    const throttledCount = fresh.length - kept.length;

    // Honor user battery/speed sharing preferences (migration 0034).
    let shareBattery = true;
    let shareSpeed = true;
    try {
      const { data: metricPrefs, error: metricPrefError } = await admin
        .from("profiles")
        .select("share_battery_enabled, share_speed_enabled")
        .eq("id", userId)
        .maybeSingle();
      if (!metricPrefError && metricPrefs) {
        shareBattery = (metricPrefs as any).share_battery_enabled !== false;
        shareSpeed = (metricPrefs as any).share_speed_enabled !== false;
      }
    } catch {
      // Older schema without 0034 columns: keep default sharing behavior.
    }

    // Insert history rows with the exact column set ingest_location_batch
    // uses; ignore-duplicates on (user_id, client_point_id) is the second
    // dedupe layer.
    const { data: insertedRows, error: insertError } = await admin
      .from("location_history")
      .upsert(
        kept.map((p) => ({
          user_id: userId,
          client_point_id: p.clientPointId,
          lat: p.lat,
          lng: p.lng,
          battery_level: shareBattery ? p.batteryLevel : null,
          speed_mps: shareSpeed ? p.speedMps : null,
          accuracy_meters: p.accuracyMeters,
          is_charging: shareBattery ? p.isCharging : null,
          recorded_at: p.recordedAt,
        })),
        { onConflict: "user_id,client_point_id", ignoreDuplicates: true },
      )
      .select("client_point_id");
    if (insertError) {
      console.error("BGeo ingest history insert failed:", insertError.message);
      // Best-effort rollback of this request's claims for the points we
      // tried to store (throttled points stay claimed — intentionally
      // dropped) so the engine's retry reprocesses the kept set instead of
      // skipping them as seen.
      const rollback = await admin
        .from("bgeo_ingest_seen")
        .delete()
        .eq("user_id", userId)
        .in("uuid", kept.map((p) => p.bgeoUuid));
      if (rollback.error) {
        console.warn(
          "BGeo ingest dedupe rollback failed:",
          rollback.error.message,
        );
      }
      return jsonResponse({ error: "Ingest failed. Please retry." }, 500);
    }
    const insertedIds = new Set(
      ((insertedRows ?? []) as { client_point_id: string }[]).map(
        (row) => row.client_point_id,
      ),
    );
    const insertedPoints = kept.filter((p) =>
      insertedIds.has(p.clientPointId),
    );

    // Live pin: update only from the newest inserted point, and only when it
    // is not older than the stored pin (same guard as the RPC). PostgREST
    // upserts cannot express that condition, so read-then-write; a race here
    // is cosmetic (next batch corrects it) and history stays authoritative.
    // A live failure is logged, not failed: returning 500 now would make the
    // engine retry a batch whose uuids are already claimed as seen.
    // Check if the user has an active Live Link so we can feed live_locations
    // every 5-10s from accurate BGeo fixes without bloating location_history.
    let hasActiveLiveLink = false;
    try {
      const { data: activeLinkFlag, error: activeLinkError } = await admin.rpc(
        "has_active_live_link",
        { p_user_id: userId },
      );
      if (!activeLinkError && activeLinkFlag === true) {
        hasActiveLiveLink = true;
      }
    } catch {
      // Migration 0036 not deployed yet; keep default 30s live_locations behavior.
    }

    // Live pin: when an active Live Link exists, evaluate all fresh sorted BGeo
    // fixes with outlier/drift guards; otherwise evaluate only newly inserted
    // history rows. History remains strictly throttled to 30s either way.
    const liveCandidates = hasActiveLiveLink ? freshSorted : insertedPoints;
    if (liveCandidates.length > 0) {
      try {
        const { data: live } = await admin
          .from("live_locations")
          .select("lat, lng, accuracy_meters, recorded_at")
          .eq("user_id", userId)
          .maybeSingle();
        const storedPin: StoredLivePin | null = live
          ? {
              lat: typeof live.lat === "number" ? live.lat : null,
              lng: typeof live.lng === "number" ? live.lng : null,
              accuracyMeters:
                typeof live.accuracy_meters === "number"
                  ? live.accuracy_meters
                  : null,
              recordedAtMs: live.recorded_at
                ? Date.parse(live.recorded_at as string)
                : NaN,
            }
          : null;

        const chosen = selectLivePinCandidate(
          liveCandidates,
          storedPin,
          hasActiveLiveLink,
        );
        if (chosen) {
          const { error: liveError } = await admin
            .from("live_locations")
            .upsert(
              {
                user_id: userId,
                lat: chosen.lat,
                lng: chosen.lng,
                battery_level: shareBattery ? chosen.batteryLevel : null,
                is_charging: shareBattery ? (chosen.isCharging ?? false) : false,
                accuracy_meters: chosen.accuracyMeters,
                speed_mps: shareSpeed ? chosen.speedMps : null,
                recorded_at: chosen.recordedAt,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "user_id" },
            );
          if (liveError) {
            console.warn("BGeo ingest live update failed:", liveError.message);
          }
        }
      } catch (e) {
        console.warn(
          "BGeo ingest live update failed:",
          e instanceof Error ? e.message : e,
        );
      }
    }

    console.log(
      `bgeo-ingest user=${userId} received=${received} inserted=${insertedPoints.length} throttled=${throttledCount} invalid=${invalid}`,
    );
    return jsonResponse(summary(insertedPoints.length, throttledCount));
  } catch (e) {
    console.error("BGeo ingest failed:", e instanceof Error ? e.message : e);
    return jsonResponse(
      { error: "Ingest failed. Please retry." },
      500,
    );
  }
});
