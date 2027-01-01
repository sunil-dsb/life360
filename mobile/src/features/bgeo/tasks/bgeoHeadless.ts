import { Platform } from "react-native";
import type {
  CrashEvent,
  GeofenceEvent,
  HeadlessEvent,
  MotionChangeEvent,
} from "@dc-bgeo/react-native-background-geolocation";

import { getSharingPaused } from "@/lib/db";
import { handleBgeoGeofenceEvent } from "@/features/locations/services/bgeoPlaces";
import { BGEO_SERVING_ENABLED, BGEO_SHADOW_ENABLED } from "../config";
import { registerBgeoShadowLifecycle } from "../services/bgeo";
import { getBgeoNative } from "../services/bgeoNative";
import {
  recordBgeoCrashCandidate,
  recordBgeoMotionSample,
} from "../services/shadowLog";

/**
 * Headless entry point, registered at module scope (imported by
 * mobile/index.ts BEFORE expo-router/entry, following the Stage 0 harness)
 * so Android headless wakeups find it even when the app was killed.
 *
 * Stage 1A shadow only for crash/motion: logged and persisted locally, no
 * user-facing alert, no SOS. Geofence events (serving gate only) are the
 * exception: they enqueue arrival/left events into the existing place
 * queue exactly like the JS engine did. High-frequency location fixes are
 * never dispatched headlessly by the engine (see HeadlessEvent), and
 * heartbeat/http/etc. events are deliberately ignored here.
 *
 * Registration is skipped entirely when the shadow flag is off (all release
 * builds), so production behavior is unchanged.
 */

async function isSharingPausedFailClosed(): Promise<boolean> {
  try {
    return await getSharingPaused();
  } catch {
    // Privacy promise wins: unknown pause state = drop the candidate.
    return true;
  }
}

async function handleHeadlessEvent(event: HeadlessEvent): Promise<void> {
  if (!BGEO_SHADOW_ENABLED) return;

  if (event.name === "crash") {
    if (await isSharingPausedFailClosed()) {
      console.warn(
        "[BGEO-SHADOW] headless crash candidate dropped: sharing is paused"
      );
      return;
    }
    // Headless payloads are flattened alongside `name`; rebuild the typed
    // crash shape the shadow log expects.
    const crash: CrashEvent = {
      timestamp: String(event.timestamp ?? new Date().toISOString()),
      peakG: Number(event.peakG ?? 0),
      impactDurationMs: Number(event.impactDurationMs ?? 0),
      preImpactSpeedMps: Number(event.preImpactSpeedMps ?? 0),
      location: (event.location ?? null) as CrashEvent["location"],
    };
    console.log(
      `[BGEO-SHADOW] headless crash candidate (shadow only, no alert) ` +
        `peakG=${crash.peakG} durationMs=${crash.impactDurationMs} ` +
        `preSpeedMps=${crash.preImpactSpeedMps} ts=${crash.timestamp}`
    );
    await recordBgeoCrashCandidate(crash, "headless");
    return;
  }

  if (event.name === "geofence") {
    // Places (serving gate): native ENTER/EXIT enqueues into the same
    // place_event_queue the foreground path flushes; the handler itself
    // re-checks the pause flag fail-closed and no-ops when serving is off.
    if (!BGEO_SERVING_ENABLED) return;
    const geofenceEvent: GeofenceEvent = {
      identifier: String(event.identifier ?? ""),
      action: event.action,
      location: event.location,
      extras: event.extras,
    };
    await handleBgeoGeofenceEvent(geofenceEvent);
    return;
  }

  if (event.name === "motionchange") {
    if (await isSharingPausedFailClosed()) return;
    const motion: MotionChangeEvent = {
      isMoving: Boolean(event.isMoving),
      location: (event.location ?? null) as MotionChangeEvent["location"],
    };
    await recordBgeoMotionSample(motion);
  }
}

if (
  BGEO_SHADOW_ENABLED &&
  (Platform.OS === "android" || Platform.OS === "ios")
) {
  getBgeoNative().registerHeadlessTask((event) => {
    void handleHeadlessEvent(event).catch((e) => {
      console.warn(
        "[BGEO-SHADOW] headless handler failed:",
        e instanceof Error ? e.message : e
      );
    });
  });
  // Foreground-resume reconciliation lives here because this module is the
  // one import guaranteed to run before the router (and in headless wakes).
  registerBgeoShadowLifecycle();
}
