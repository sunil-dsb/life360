import type { Config } from "@dc-bgeo/react-native-background-geolocation";

import { APP_CONFIG } from "@/lib/config";

/**
 * Stage 1A shadow mode: BGeo runs persist-only in Dev builds so we can compare
 * its fixes / crash candidates against the live expo-location pipeline, which
 * stays the system of record. Nothing here serves location or alerts anyone,
 * and BGeo itself uploads nothing (no url below); only crash candidates may
 * flush best-effort to `crash_detection_logs` (see services/shadowLog.ts).
 * Rollback = turn the flag off.
 *
 * Enable (Dev only): set EXPO_PUBLIC_BGEO_SHADOW_ENABLED=1 in mobile/.env (or
 * the shell env) before starting Metro / building the Dev app. The underlying
 * flag is already __DEV__-gated in lib/config.ts, so release builds can never
 * enable shadow mode.
 */
export const BGEO_SHADOW_ENABLED: boolean = APP_CONFIG.bgeoShadowEnabled;

/** Crash gate: ignore impacts below 25 km/h. Stage 2 tunes this. */
export const BGEO_CRASH_MIN_SPEED_MPS = 6.94;

/** Crash gate: impact peak threshold in g. Stage 2 tunes this. */
export const BGEO_CRASH_IMPACT_THRESHOLD_G = 2.5;

/**
 * Persist shadow location samples at most this often — matching the existing
 * pipeline's 30s moving upload cadence so the two streams compare 1:1. The
 * engine itself still decides when to emit fixes (distanceFilter below).
 */
export const BGEO_SHADOW_LOCATION_SAMPLE_MIN_INTERVAL_MS = 30_000;

/**
 * Native geofence EXIT confirmation delay. Mirrors the JS geofence engine's
 * departure rule (confirmed outside continuously for 2 minutes before a
 * "left" event) so migrating places to BGeo geofences keeps alert timing
 * familiar. Applied per-geofence at registration, not in the engine config.
 */
export const BGEO_GEOFENCE_LOITERING_DELAY_MS = 120_000;

/**
 * Persist-only BGeo config (mirrors the proven Stage 0 harness config).
 *
 * Deliberately absent:
 * - `url` — no upload endpoint exists yet, so the engine queues locally and
 *   sends nothing (Stage 1B adds the native uploader). A cap on queued
 *   records keeps that never-drained queue bounded during long shadow runs.
 * - geofences in ready() config — place circles are registered separately
 *   with addGeofences() by locations/services/bgeoPlaces.ts once the places
 *   cache syncs (Stage 1B serving gate; the JS engine still owns places
 *   whenever BGeo serving is off, e.g. release builds).
 */
/** Stage 1B serving: native uploader → bgeo-ingest (Dev only, needs shadow). */
export const BGEO_SERVING_ENABLED: boolean =
  APP_CONFIG.bgeoServingEnabled && BGEO_SHADOW_ENABLED;

function supabaseOrigin(): string {
  return APP_CONFIG.supabaseUrl.replace(/\/+$/, "");
}

export interface BgeoServingAuth {
  /** Bearer credential for bgeo-ingest: backend-minted ingest token when
   * available, else the live Supabase access token (fallback). */
  authorization: string;
  mode: "ingest" | "user-jwt";
}

/**
 * Uploader fields for Stage 1B serving.
 *
 * Deliberately NO native `authorization` refresh block: letting the BGeo
 * engine refresh the Supabase session races the JS client's auto-refresh
 * over the same rotating refresh token — verified on emulator to revoke
 * the token family (uploads stuck on HTTP 401, JS session deleted). JS is
 * the single owner of session refresh; the engine only ever receives a
 * finished bearer credential (90-day backend-minted ingest token in normal
 * operation, live access token as fallback). Batched (25 fixes/request) to
 * keep request count sane while moving at 1 s cadence.
 *
 * The empty `authorization` / `refreshToken` fields below are sent on purpose:
 * pre-0660aa7 builds persisted a native-refresh block in the engine prefs,
 * and `applyConfig` merges into that stored config instead of replacing it —
 * omitting the keys left the stale block alive (observed on device: engine
 * refreshed the user session itself after an HTTP 401, overwriting the
 * ingest-token header). Present-but-empty values replace the persisted block.
 */
export function buildBgeoServingFields(auth: BgeoServingAuth): Config {
  const origin = supabaseOrigin();
  return {
    url: `${origin}/functions/v1/bgeo-ingest`,
    method: "POST",
    headers: {
      apikey: APP_CONFIG.supabasePublishableKey,
      Authorization: `Bearer ${auth.authorization}`,
    },
    batchSync: true,
    maxBatchSize: 25,
    autoSync: true,
    authorization: {},
    refreshToken: "",
  };
}

export const BGEO_SHADOW_CONFIG: Config = {
  // -1 === DESIRED_ACCURACY_HIGH on the BGeo bridge.
  desiredAccuracy: -1,
  // distanceFilter pinned at 1m (no speed elasticity): crash confirmation
  // needs post-impact GPS fixes showing the speed collapse within ~20s.
  // With the elastic default (10m growing to 30-40m at speed) a stopped
  // vehicle produces no displacement, so no collapse fix ever arrives and
  // the candidate is silently discarded (verified on emulator 2026-12-31).
  distanceFilter: 1,
  disableElasticity: true,
  // Maps the existing 60s stationary cadence (Android fused interval).
  stationaryLocationUpdateInterval: 60_000,
  stopTimeout: 5,
  // No per-event debug sounds while driving; the native log (level 3 = INFO)
  // is enough for the shadow comparison.
  debug: false,
  logLevel: 3,
  startOnBoot: false,
  // false: swiping the app from recents must NOT stop tracking — serving
  // uploads and crash detection have to survive exactly that case (verified
  // on emulator: with true, onTaskRemoved stops the engine and nothing
  // wakes it again until relaunch). Privacy is unaffected: pausing sharing
  // in-app still stops the engine immediately (services/sharing.ts).
  stopOnTerminate: false,
  maxRecordsToPersist: 1000,
  crashDetection: {
    enabled: true,
    minSpeed: BGEO_CRASH_MIN_SPEED_MPS,
    impactThreshold: BGEO_CRASH_IMPACT_THRESHOLD_G,
  },
};
