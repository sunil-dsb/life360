const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "";
const SUPABASE_PUBLISHABLE_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "";

/**
 * Public base URL for invite links. Defaults to the Supabase Edge Function
 * that redirects into the app (supabase/functions/invite). Override with
 * EXPO_PUBLIC_INVITE_BASE_URL when a branded domain is available.
 */
const INVITE_BASE_URL =
  process.env.EXPO_PUBLIC_INVITE_BASE_URL ||
  (SUPABASE_URL ? `${SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/invite` : "");

/** Public Vercel web viewer base URL for expiring live location links. */
const LIVE_LINK_BASE_URL = (process.env.EXPO_PUBLIC_LIVE_LINK_BASE_URL || "")
  .trim()
  .replace(/\/+$/, "");

// Reverse geocoding for location history uses Photon's /reverse endpoint with
// the device geocoder as fallback. Override with
// EXPO_PUBLIC_PLACE_REVERSE_URL to point at a self-hosted instance.
const PLACE_REVERSE_URL =
  process.env.EXPO_PUBLIC_PLACE_REVERSE_URL || "https://photon.komoot.io/reverse";

export const APP_CONFIG = {
  supabaseUrl: SUPABASE_URL,
  supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY,
  inviteBaseUrl: INVITE_BASE_URL,
  liveLinkBaseUrl: LIVE_LINK_BASE_URL,
  googleAuthWebClientId: process.env.EXPO_PUBLIC_GOOGLE_AUTH_WEB_CLIENT_ID || "",
  supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL || "support@safecordon.app",
  privacyPolicyUrl: process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || "",
  termsOfServiceUrl: process.env.EXPO_PUBLIC_TERMS_URL || "",
  maxOfflineQueueSize: 200,
  // Upload cadence: latest point every 30s while moving, 60s while stationary.
  // The foreground map watcher still samples every 3s for local geofence
  // detection and a live pin; only the latest point is uploaded.
  backgroundLocationDistanceInterval: 0, // meters , time-based
  backgroundLocationTimeInterval: 30000, // ms , 30s moving/default sampling
  backgroundLocationStationaryTimeInterval: 60000, // ms , 60s stationary sampling
  // Time-only (0m) so a still phone still emits the 60s fix.
  backgroundLocationStationaryDistanceInterval: 0, // meters
  backgroundUploadHeartbeatMs: 60 * 1000, // kept for config compatibility
  offlineRetryBaseDelayMs: 15000,
  offlineRetryMaxDelayMs: 15 * 60 * 1000,
  geofenceCooldownMinutes: 2,
  defaultPlaceRadiusMeters: 150,
  fetchTimeoutMs: 8000,
  mapStyleUrl:
    process.env.EXPO_PUBLIC_MAP_STYLE_URL ||
    "https://tiles.openfreemap.org/styles/liberty",
  // Reverse geocoding for location history (device geocoder is the fallback).
  placeReverseUrl: PLACE_REVERSE_URL,
  defaultMapZoom: 15,
  minMapZoom: 1,
  maxMapZoom: 19,
  presencePollMs: 60_000,
  presenceStaleSeconds: 600,
  // BGeo shadow mode (Stage 1A, Dev builds only): runs the BGeo engine
  // persist-only for comparison/logging. Never on in release builds.
  // Enable in Dev by setting EXPO_PUBLIC_BGEO_SHADOW_ENABLED=1 (mobile/.env
  // or shell env) before starting Metro / building the Dev app.
  bgeoShadowEnabled:
    __DEV__ && process.env.EXPO_PUBLIC_BGEO_SHADOW_ENABLED === "1",
  // Stage 1B serving (Dev builds only): BGeo native uploader targets the
  // bgeo-ingest Edge Function and writes live/history server-side. Requires
  // the shadow flag too (see features/bgeo/config.ts). The expo-location
  // pipeline stays in place as fallback until serving parity is proven.
  // Enable in Dev with EXPO_PUBLIC_BGEO_SERVING_ENABLED=1 (mobile/.env).
  bgeoServingEnabled:
    __DEV__ && process.env.EXPO_PUBLIC_BGEO_SERVING_ENABLED === "1",
  healthCheckIntervalMs: 20_000,
  healthCheckOfflineIntervalMs: 5_000,
} as const;

export type AppConfig = typeof APP_CONFIG;

export type ApiErrorKind = "network" | "timeout" | "server" | "client";

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly cause?: Error;
  readonly devHint?: string;

  constructor(
    message: string,
    opts: {
      kind: ApiErrorKind;
      status?: number;
      cause?: Error;
      devHint?: string;
    }
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = opts.kind;
    this.status = opts.status;
    this.cause = opts.cause;
    this.devHint = opts.devHint;
  }
}

export async function fetchWithTimeout(
  input: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<Response> {
  const { timeoutMs = APP_CONFIG.fetchTimeoutMs, ...fetchInit } = init ?? {};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...fetchInit, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Lightweight Supabase health probe used by the connection monitor.
 * Uses the Auth health endpoint so it works before any user signs in.
 */
export async function checkHealth(
  signal?: AbortSignal
): Promise<{ ok: boolean; status?: number; devHint?: string }> {
  const start = Date.now();
  if (!APP_CONFIG.supabaseUrl) {
    return { ok: false, devHint: __DEV__ ? "Missing EXPO_PUBLIC_SUPABASE_URL" : undefined };
  }

  const timeout = APP_CONFIG.fetchTimeoutMs;
  const controller = new AbortController();
  const abortSignal = signal && !signal.aborted ? signal : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${APP_CONFIG.supabaseUrl}/auth/v1/health`, {
      method: "GET",
      headers: APP_CONFIG.supabasePublishableKey
        ? { apikey: APP_CONFIG.supabasePublishableKey }
        : undefined,
      signal: abortSignal,
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status };
  } catch (err) {
    const cause = err instanceof Error ? err : new Error(String(err));
    return {
      ok: false,
      status: undefined,
      devHint: __DEV__
        ? `health probe failed after ${Date.now() - start} ms: ${cause.message}`
        : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}
