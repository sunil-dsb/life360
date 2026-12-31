import * as ExpoLocation from "expo-location";
import { AppState, Platform } from "react-native";
import type {
  CrashEvent,
  Location as BgeoLocation,
  MotionChangeEvent,
  Subscription,
} from "@dc-bgeo/react-native-background-geolocation";

import { getSharingPaused } from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import {
  BGEO_SERVING_ENABLED,
  BGEO_SHADOW_CONFIG,
  BGEO_SHADOW_ENABLED,
  buildBgeoServingFields,
  type BgeoServingTokens,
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
 * applyServingConfig below. No geofences are added, and no event is ever
 * surfaced to the user.
 */

let subscriptions: Subscription[] = [];
let initialized = false;
let initPromise: Promise<boolean> | null = null;
let reconcilePromise: Promise<boolean> | null = null;
let lifecycleRegistered = false;
let lastServingAccessToken: string | null = null;
let servingAuthRegistered = false;

async function getServingTokens(): Promise<BgeoServingTokens | null> {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session?.access_token) return null;
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token ?? null,
  };
}

/**
 * Stage 1B: push uploader URL/headers/tokens into the running engine.
 * Called at ready() time and again whenever the Supabase access token
 * rotates, so uploads never keep using a stale JWT while JS is alive.
 * (Killed-app expiry is covered by the engine's native refresh block.)
 * Never logs token values.
 */
async function applyServingConfig(
  tokens?: BgeoServingTokens | null
): Promise<boolean> {
  if (!BGEO_SERVING_ENABLED || !initialized) return false;
  const resolved = tokens ?? (await getServingTokens().catch(() => null));
  if (!resolved?.accessToken) return false;
  if (resolved.accessToken === lastServingAccessToken) return true;
  await getBgeoNative().setConfig(buildBgeoServingFields(resolved));
  lastServingAccessToken = resolved.accessToken;
  console.log("[BGEO-SERVING] uploader configured (bgeo-ingest)");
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
    // Native token-refresh outcomes (serving only). Log field names only —
    // never token values — and never overwrite a native refresh from JS:
    // the JS session may be staler than the engine's refreshed tokens.
    ...(BGEO_SERVING_ENABLED
      ? [
          getBgeoNative().onAuthorization((event: unknown) => {
            const keys =
              event && typeof event === "object"
                ? Object.keys(event as Record<string, unknown>).join(",")
                : "none";
            console.log(`[BGEO-SERVING] onAuthorization fields=${keys}`);
          }),
        ]
      : []),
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
      const servingTokens = BGEO_SERVING_ENABLED
        ? await getServingTokens().catch(() => null)
        : null;
      const config = servingTokens
        ? { ...BGEO_SHADOW_CONFIG, ...buildBgeoServingFields(servingTokens) }
        : BGEO_SHADOW_CONFIG;
      const state = await getBgeoNative().ready(config);
      initialized = true;
      if (servingTokens) {
        lastServingAccessToken = servingTokens.accessToken;
        console.log("[BGEO-SERVING] uploader configured (bgeo-ingest)");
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
      void flushBgeoShadowCrashCandidates().catch(() => undefined);
      return true;
    }

    const started = await getBgeoNative().start();
    console.log(`[BGEO-SHADOW] start() ok enabled=${started.enabled}`);
    if (started.enabled) {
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
  // Stage 1B: keep the native uploader's JWT current while JS is alive.
  // Lifetime-of-app subscription, registered once (like AppState below).
  if (BGEO_SERVING_ENABLED && !servingAuthRegistered) {
    servingAuthRegistered = true;
    supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        lastServingAccessToken = null;
        return;
      }
      if (!initialized) return;
      void applyServingConfig({
        accessToken: session.access_token,
        refreshToken: session.refresh_token ?? null,
      }).catch((e) =>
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
