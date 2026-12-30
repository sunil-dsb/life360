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
 * Persist-only BGeo config (mirrors the proven Stage 0 harness config).
 *
 * Deliberately absent:
 * - `url` — no upload endpoint exists yet, so the engine queues locally and
 *   sends nothing (Stage 1B adds the native uploader). A cap on queued
 *   records keeps that never-drained queue bounded during long shadow runs.
 * - geofences — server-side Places checks stay first (Stage 4 moves them).
 */
export const BGEO_SHADOW_CONFIG: Config = {
  // -1 === DESIRED_ACCURACY_HIGH on the BGeo bridge.
  desiredAccuracy: -1,
  distanceFilter: 10,
  // Maps the existing 60s stationary cadence (Android fused interval).
  stationaryLocationUpdateInterval: 60_000,
  stopTimeout: 5,
  // No per-event debug sounds while driving; the native log (level 3 = INFO)
  // is enough for the shadow comparison.
  debug: false,
  logLevel: 3,
  startOnBoot: false,
  stopOnTerminate: true,
  maxRecordsToPersist: 1000,
  crashDetection: {
    enabled: true,
    minSpeed: BGEO_CRASH_MIN_SPEED_MPS,
    impactThreshold: BGEO_CRASH_IMPACT_THRESHOLD_G,
  },
};
