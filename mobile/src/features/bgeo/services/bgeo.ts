import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ExpoLocation from "expo-location";
import { AppState, Platform } from "react-native";
import type {
  CrashEvent,
  GeofenceEvent,
  Location as BgeoLocation,
  MotionChangeEvent,
  Subscription,
} from "@dc-bgeo/react-native-background-geolocation";

import { APP_CONFIG } from "@/lib/config";
import { getSharingPaused } from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import {
  BGEO_SERVING_ENABLED,
  BGEO_SHADOW_CONFIG,
  BGEO_SHADOW_ENABLED,
  buildBgeoServingFields,
  type BgeoServingAuth,
} from "../config";
import { getBgeoNative } from "./bgeoNative";
import {
  flushBgeoShadowCrashCandidates,
  recordBgeoCrashCandidate,
  recordBgeoLocationSample,
  recordBgeoMotionSample,
} from "./shadowLog";

/**
 * Stage 1A shadow lifecycle.
 *
 * Mirrors the existing expo-location patterns:
 * - foreground-only start (Android rejects FGS starts from the background),
 *   exactly like `applySamplingProfile` / `startBackgroundSharing`;
 * - a single in-flight promise so repeated reconciles are idempotent;
 * - failures warn and resolve false instead of throwing into app startup.
 *
 * Privacy rule (same all stages): sharing paused = BGeo stopped, crash
 * detection included. The start decision fails closed (a DB read error is
 * treated as paused), and event handlers re-check the pause flag before
 * persisting — a candidate that arrives while paused is dropped and stops
 * the engine. Instant stop on pause/resume is wired at the sharing choke
 * point: locations/services/sharing.ts `stopBackgroundSharing` /
 * `startBackgroundSharingInternal` call stop/reconcile here, so the Settings
 * toggle, Map resume, and sign-out all stop/start BGeo in the same instant.
 *
 * Everything here is log + local-persist only (aside from the best-effort
 * crash-candidate flush in shadowLog.ts). Stage 1B serving (separate Dev
 * flag) additionally points the native uploader at bgeo-ingest — see
 * applyServingConfig below. Place geofences are owned by
 * locations/services/bgeoPlaces.ts (registered there, forwarded here via
 * the handler registry below) and are active only under the same serving
 * gate; crash events remain log-only shadow and are never surfaced to the
 * user.
 */

let subscriptions: Subscription[] = [];
let initialized = false;
let initPromise: Promise<boolean> | null = null;
let reconcilePromise: Promise<boolean> | null = null;
let lifecycleRegistered = false;
let lastServingAuthorization: string | null = null;
let servingAuthRegistered = false;

// Places bridge (locations/services/bgeoPlaces.ts): this module subscribes
// to native geofence events and forwards them to the registered handler;
// after every successful start it runs the registered sync hook so place
// circles are (re)registered with the engine from the local places cache.
// The registry keeps bgeo from importing locations services (which import
// this module at the sharing choke point), avoiding an import cycle.
let geofenceEventHandler:
  | ((event: GeofenceEvent) => Promise<void>)
  | null = null;
let geofenceSyncHook: (() => Promise<void>) | null = null;

export function registerBgeoGeofenceHandler(
  handler: (event: GeofenceEvent) => Promise<void>
): void {
  geofenceEventHandler = handler;
}

export function registerBgeoGeofenceSyncHook(
  hook: () => Promise<void>
): void {
  geofenceSyncHook = hook;
}

function runGeofenceSyncHook(): void {
  if (!geofenceSyncHook) return;
  void geofenceSyncHook().catch((e) =>
    console.warn(
      "[BGEO-PLACES] geofence sync hook failed:",
      e instanceof Error ? e.message : e
    )
  );
}

const INGEST_TOKEN_STORAGE_KEY = "bgeo_ingest_token_v1";
// Re-mint when the cached ingest token has less than this much life left.
const INGEST_TOKEN_RENEW_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;
const INGEST_MINT_TIMEOUT_MS = 10_000;

interface CachedIngestToken {
  token: string;
  expiresAtMs: number;
}

async function readCachedIngestToken(): Promise<CachedIngestToken | null> {
  try {
    const raw = await AsyncStorage.getItem(INGEST_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedIngestToken>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    if (typeof parsed.expiresAtMs !== "number") return null;
    return { token: parsed.token, expiresAtMs: parsed.expiresAtMs };
  } catch {
    return null;
  }
}

async function cacheIngestToken(cached: CachedIngestToken): Promise<void> {
  try {
    await AsyncStorage.setItem(
      INGEST_TOKEN_STORAGE_KEY,
      JSON.stringify(cached)
    );
  } catch {
    // Cache is best-effort; the engine config still holds the credential.
  }
}

async function clearCachedIngestToken(): Promise<void> {
  try {
    await AsyncStorage.removeItem(INGEST_TOKEN_STORAGE_KEY);
  } catch {
    // Best-effort only.
  }
}

/**
 * Mint a 90-day ingest token from the bgeo-token Edge Function using the
 * live session. Returns null on any failure (offline, function not deployed
 * yet, signed out) so callers fall back gracefully. Never logs token values.
 */
async function mintIngestToken(
  accessToken: string
): Promise<CachedIngestToken | null> {
  const origin = APP_CONFIG.supabaseUrl.replace(/\/+$/, "");
  if (!origin) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INGEST_MINT_TIMEOUT_MS);
  try {
    const res = await fetch(`${origin}/functions/v1/bgeo-token`, {
      method: "POST",
      headers: {
        apikey: APP_CONFIG.supabasePublishableKey,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      token?: unknown;
      expires_at?: unknown;
    } | null;
    if (!data || typeof data.token !== "string" || !data.token) return null;
    const expMs =
      typeof data.expires_at === "string" ? Date.parse(data.expires_at) : NaN;
    return {
      token: data.token,
      // Backend always sends expires_at; default generously if it is absent.
      expiresAtMs: Number.isFinite(expMs)
        ? expMs
        : Date.now() + 80 * 24 * 60 * 60 * 1000,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolve the bearer credential for the native uploader, in order:
 * 1) cached backend-minted ingest token with >7 days left (normal case:
 *    session-independent, survives killed-app periods),
 * 2) freshly minted ingest token,
 * 3) any cached ingest token that has not expired yet,
 * 4) the live Supabase access token (fallback until bgeo-token is deployed;
 *    JS then remains the ONLY session refresher — see ../config.ts).
 * Never logs token values.
 */
async function resolveServingAuth(): Promise<BgeoServingAuth | null> {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session?.access_token) return null;
  const now = Date.now();
  const cached = await readCachedIngestToken();
  if (cached && cached.expiresAtMs > now + INGEST_TOKEN_RENEW_BEFORE_MS) {
    return { authorization: cached.token, mode: "ingest" };
  }
  const minted = await mintIngestToken(session.access_token).catch(
    () => null
  );
  if (minted) {
    await cacheIngestToken(minted);
    return { authorization: minted.token, mode: "ingest" };
  }
  if (cached && cached.expiresAtMs > now) {
    return { authorization: cached.token, mode: "ingest" };
  }
  return { authorization: session.access_token, mode: "user-jwt" };
}

/**
 * Stage 1B: push uploader URL/headers into the running engine. Called at
 * ready() time and again on auth-state changes. In ingest mode the
 * credential rarely changes; in fallback user-JWT mode this pushes each
 * rotated access token so uploads never keep using a stale JWT while JS
 * is alive. Never logs token values.
 */
async function applyServingConfig(
  resolvedAuth?: BgeoServingAuth | null
): Promise<boolean> {
  if (!BGEO_SERVING_ENABLED || !initialized) return false;
  const auth = resolvedAuth ?? (await resolveServingAuth().catch(() => null));
  if (!auth?.authorization) return false;
  if (auth.authorization === lastServingAuthorization) return true;
  await getBgeoNative().setConfig(buildBgeoServingFields(auth));
  lastServingAuthorization = auth.authorization;
  console.log(
    `[BGEO-SERVING] uploader configured (bgeo-ingest, auth=${auth.mode})`
  );
  return true;
}

async function isSharingPausedFailClosed(): Promise<boolean> {
  try {
    return await getSharingPaused();
  } catch {
    // Privacy promise wins over availability: unknown pause state = paused.
    return true;
  }
}

async function hasBackgroundPermission(): Promise<boolean> {
  try {
    const bg = await ExpoLocation.getBackgroundPermissionsAsync();
    return bg.status === "granted";
  } catch {
    return false;
  }
}

async function handleCrash(event: CrashEvent): Promise<void> {
  if (await isSharingPausedFailClosed()) {
    console.warn(
      "[BGEO-SHADOW] crash candidate dropped: sharing is paused"
    );
    await stopBgeoShadowInternal().catch(() => undefined);
    return;
  }
  console.log(
    `[BGEO-SHADOW] crash candidate (shadow only, no alert) ` +
      `peakG=${event.peakG} durationMs=${event.impactDurationMs} ` +
      `preSpeedMps=${event.preImpactSpeedMps} ts=${event.timestamp}`
  );
  await recordBgeoCrashCandidate(event, "js");
}

async function handleLocation(location: BgeoLocation): Promise<void> {
  if (await isSharingPausedFailClosed()) {
    await stopBgeoShadowInternal().catch(() => undefined);
    return;
  }
  const persisted = await recordBgeoLocationSample(location);
  if (persisted) {
    console.log(
      `[BGEO-SHADOW] location sample lat=${location.coords.latitude.toFixed(5)} ` +
        `lng=${location.coords.longitude.toFixed(5)}`
    );
  }
}

async function handleMotionChange(event: MotionChangeEvent): Promise<void> {
  if (await isSharingPausedFailClosed()) {
    await stopBgeoShadowInternal().catch(() => undefined);
    return;
  }
  console.log(`[BGEO-SHADOW] motionchange isMoving=${event.isMoving}`);
  await recordBgeoMotionSample(event);
}

function ensureSubscriptions(): void {
  if (subscriptions.length > 0) return;
  subscriptions = [
    getBgeoNative().onCrash((event) => {
      void handleCrash(event).catch((e) => {
        console.warn("[BGEO-SHADOW] onCrash handler failed:", e);
      });
    }),
    getBgeoNative().onLocation((location) => {
      void handleLocation(location).catch((e) => {
        console.warn("[BGEO-SHADOW] onLocation handler failed:", e);
      });
    }),
    getBgeoNative().onMotionChange((event) => {
      void handleMotionChange(event).catch((e) => {
        console.warn("[BGEO-SHADOW] onMotionChange handler failed:", e);
      });
    }),
    getBgeoNative().onGeofence((event) => {
      if (!geofenceEventHandler) return;
      void geofenceEventHandler(event).catch((e) => {
        console.warn(
          "[BGEO-PLACES] onGeofence handler failed:",
          e instanceof Error ? e.message : e
        );
      });
    }),
    // No onAuthorization subscription: the engine is never given a refresh
    // token (see ../config.ts), so there are no native refresh outcomes.
  ];
}

/**
 * Idempotent `ready()` with the persist-only shadow config. Subscriptions are
 * registered first (Stage 0 harness pattern) so no early event is missed.
 * Resolves false when the flag is off or `ready()` fails; a failed attempt
 * clears its in-flight promise so the next reconcile can retry.
 */
export function initBgeoShadow(): Promise<boolean> {
  if (!BGEO_SHADOW_ENABLED) return Promise.resolve(false);
  if (initialized) return Promise.resolve(true);
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      ensureSubscriptions();
      const servingAuth = BGEO_SERVING_ENABLED
        ? await resolveServingAuth().catch(() => null)
        : null;
      const config = servingAuth
        ? { ...BGEO_SHADOW_CONFIG, ...buildBgeoServingFields(servingAuth) }
        : BGEO_SHADOW_CONFIG;
      const state = await getBgeoNative().ready(config);
      initialized = true;
      if (servingAuth) {
        lastServingAuthorization = servingAuth.authorization;
        console.log(
          `[BGEO-SERVING] uploader configured (bgeo-ingest, auth=${servingAuth.mode})`
        );
      }
      console.log(
        `[BGEO-SHADOW] ready() ok enabled=${state.enabled} ` +
          `crashDetection=${JSON.stringify(BGEO_SHADOW_CONFIG.crashDetection)}`
      );
      return true;
    } catch (e) {
      console.warn(
        "[BGEO-SHADOW] ready() failed:",
        e instanceof Error ? e.message : e
      );
      subscriptions.forEach((sub) => sub.remove());
      subscriptions = [];
      initPromise = null;
      return false;
    }
  })();

  return initPromise;
}

async function stopBgeoShadowInternal(): Promise<boolean> {
  if (!initialized) return true;
  try {
    const state = await getBgeoNative().stop();
    return !state.enabled;
  } catch (e) {
    console.warn(
      "[BGEO-SHADOW] stop() failed:",
      e instanceof Error ? e.message : e
    );
    return false;
  }
}

/**
 * Stop the shadow engine (crash detection included). Safe to call repeatedly;
 * waits for any in-flight reconcile so a start cannot land after the stop.
 */
export async function stopBgeoShadow(): Promise<boolean> {
  if (reconcilePromise) {
    await reconcilePromise.catch(() => false);
  }
  return stopBgeoShadowInternal();
}

async function reconcileOnce(): Promise<boolean> {
  try {
    if (Platform.OS !== "android" && Platform.OS !== "ios") return false;
    // Foreground starts only — background starts are rejected by Android and
    // the next foreground resume reconciles instead (applySamplingProfile).
    if (AppState.currentState !== "active") return false;

    if (await isSharingPausedFailClosed()) {
      await stopBgeoShadowInternal();
      return false;
    }

    if (!(await hasBackgroundPermission())) return false;

    const userId = await getCurrentUserId().catch(() => null);
    if (!userId) return false;

    if (!(await initBgeoShadow())) return false;

    const state = await getBgeoNative().getState().catch(() => null);
    if (state?.enabled) {
      runGeofenceSyncHook();
      void flushBgeoShadowCrashCandidates().catch(() => undefined);
      return true;
    }

    const started = await getBgeoNative().start();
    console.log(`[BGEO-SHADOW] start() ok enabled=${started.enabled}`);
    if (started.enabled) {
      runGeofenceSyncHook();
      void flushBgeoShadowCrashCandidates().catch(() => undefined);
    }
    return started.enabled;
  } catch (e) {
    // Background-start rejections and friends stay quiet: the next
    // foreground resume retries. Anything else is still only a warning —
    // shadow mode must never break app startup.
    console.warn(
      "[BGEO-SHADOW] reconcile failed:",
      e instanceof Error ? e.message : e
    );
    return false;
  }
}

/**
 * Reconcile the engine with the current gates: flag on, app foreground,
 * sharing not paused, background permission granted, user signed in.
 * Idempotent and serialized — safe to call on every foreground resume.
 */
export function reconcileBgeoShadow(): Promise<boolean> {
  if (!BGEO_SHADOW_ENABLED) return Promise.resolve(false);
  if (reconcilePromise) return reconcilePromise;
  reconcilePromise = reconcileOnce().finally(() => {
    reconcilePromise = null;
  });
  return reconcilePromise;
}

/** Explicit start request; subject to exactly the reconcile gates above. */
export function startBgeoShadow(): Promise<boolean> {
  return reconcileBgeoShadow();
}

/**
 * Register the foreground-resume reconciliation once. Called at module scope
 * from tasks/bgeoHeadless.ts (imported by index.ts before the router) so the
 * shadow engine starts/stops correctly in Dev builds without other features
 * having to know about it. No-ops entirely when the shadow flag is off.
 */
export function registerBgeoShadowLifecycle(): void {
  if (!BGEO_SHADOW_ENABLED || lifecycleRegistered) return;
  lifecycleRegistered = true;
  // Stage 1B: keep the native uploader's credential current while JS is
  // alive. In ingest mode it rarely changes; in fallback user-JWT mode this
  // pushes each rotated access token. Sign-out clears the cached ingest
  // token so a different account never inherits it. Lifetime-of-app
  // subscription, registered once (like AppState below).
  if (BGEO_SERVING_ENABLED && !servingAuthRegistered) {
    servingAuthRegistered = true;
    supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        lastServingAuthorization = null;
        void clearCachedIngestToken().catch(() => undefined);
        return;
      }
      if (!initialized) return;
      void applyServingConfig().catch((e) =>
        console.warn(
          "[BGEO-SERVING] token update failed:",
          e instanceof Error ? e.message : e
        )
      );
    });
  }
  // Lifetime-of-app listener, registered once; intentionally never removed.
  AppState.addEventListener("change", (next) => {
    if (next === "active") {
      void reconcileBgeoShadow();
    }
  });
  if (AppState.currentState === "active") {
    void reconcileBgeoShadow();
  }
}
