import * as Location from "expo-location";
import { AppState } from "react-native";

import {
  clearOfflineQueueForUser,
  getBatterySharingPaused,
  getLocationConfigVersion,
  getMetricSharingSyncPending,
  getPendingCircleSharing,
  getSharingPaused,
  getSharingSyncPending,
  getSpeedSharingPaused,
  setBatterySharingPaused,
  setLocationConfigVersion,
  setMetricSharingSyncPending,
  setPendingCircleSharing,
  setSharingPaused,
  setSharingSyncPending,
  setSpeedSharingPaused,
} from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import { getMyCircles } from "@/features/circles/services/circles";
import {
  reconcileBgeoShadow,
  stopBgeoShadow,
} from "@/features/bgeo/services/bgeo";
import {
  mergePendingCircleSharing,
  type CircleSharingOption,
} from "./circleSharingPolicy";
import {
  BACKGROUND_LOCATION_TASK,
  samplingProfile,
  type SamplingMode,
} from "../tasks/constants";
import {
  getAppliedSamplingMode,
  getSamplingState,
  setAppliedSamplingMode,
} from "../tasks/sampling";
import { reportDeviceHealth } from "../tasks/health";
import {
  clearLocalGeofenceForCircle,
  resetLocalGeofenceForPause,
} from "./localGeofence";

export { BACKGROUND_LOCATION_TASK };

// Keep the background task re-registering after cadence/profile changes.
const LOCATION_CONFIG_VERSION = 3;
const BROADCAST_TIMEOUT_MS = 2500;

function isBackgroundStartError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return /cannot be started when the application is in the background/i.test(message);
}

/** Start / restart the background task with a specific sampling profile. */
export async function applySamplingProfile(mode: SamplingMode): Promise<boolean> {
  // Android rejects starting the location foreground service from the
  // background. Leave the desired mode persisted and reconcile on the next
  // foreground resume instead of failing loudly.
  if (AppState.currentState !== "active") return false;

  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== "granted") return false;

    // Calling start on an already-registered task updates its options without
    // unregistering it. Do not stop first: if the restart is rejected, the
    // existing tracking task must remain registered.
    try {
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, samplingProfile(mode));
    } catch (startError) {
      if (isBackgroundStartError(startError)) return false;
      // Never leave tracking stopped because a profile switch was rejected:
      // restore the opposite profile and report failure.
      const fallback = mode === "moving" ? "stationary" : "moving";
      await Location.startLocationUpdatesAsync(
        BACKGROUND_LOCATION_TASK,
        samplingProfile(fallback)
      )
        .then(() => setAppliedSamplingMode(fallback))
        .catch(() => undefined);
      throw startError;
    }
    await setAppliedSamplingMode(mode);
    await setLocationConfigVersion(LOCATION_CONFIG_VERSION);
    return true;
  } catch (e) {
    if (isBackgroundStartError(e)) return false;
    console.warn("Background sampling profile unavailable:", e);
    return false;
  }
}

let startSharingInFlight: Promise<void> | null = null;
let lastLocationSyncError: string | null = null;
let lastMetricSyncError: string | null = null;

export function getLastLocationSyncError(): string | null {
  return lastLocationSyncError;
}

export function getLastMetricSyncError(): string | null {
  return lastMetricSyncError;
}

/**
 * Persists the authoritative master sharing state via security-definer RPC
 * (authenticated clients do not have direct UPDATE on public.profiles).
 * Returns whether the RPC itself already broadcast the change to circles.
 */
async function writeServerSharingState(
  enabled: boolean
): Promise<{ broadcasted: boolean }> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const rpc = await supabase.rpc("set_my_sharing_enabled", {
    p_enabled: enabled,
  });
  if (!rpc.error) {
    return { broadcasted: true };
  }

  if (await isMissingRpcError(rpc.error)) {
    const { data, error } = await supabase
      .from("profiles")
      .update({ sharing_enabled: enabled, updated_at: new Date().toISOString() })
      .eq("id", userId)
      .select("id, sharing_enabled")
      .single();

    if (error) {
      if (/permission denied/i.test(error.message ?? "")) {
        throw new Error(
          "Location sharing toggle requires database migration 0034_battery_speed_sharing.sql."
        );
      }
      throw new Error(error.message);
    }
    if (!data || data.sharing_enabled !== enabled) {
      throw new Error("Could not update sharing state.");
    }
    return { broadcasted: false };
  }

  throw new Error(rpc.error.message);
}

async function sendSharingStateBroadcast(
  circleId: string,
  userId: string,
  sharingPaused: boolean
): Promise<void> {
  const channel = supabase.channel(`circle:${circleId}`);
  try {
    const subscribed = await new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(ok);
      };
      timer = setTimeout(() => finish(false), BROADCAST_TIMEOUT_MS);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") finish(true);
        else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          finish(false);
        }
      });
    });

    if (!subscribed) return;

    await channel.send({
      type: "broadcast",
      event: "sharing_state",
      payload: {
        userId,
        sharingPaused,
        updatedAt: new Date().toISOString(),
      },
    });
  } catch {
    // Best-effort: polling and foreground resync remain the fallback.
  } finally {
    await supabase.removeChannel(channel).catch(() => undefined);
  }
}

async function isMissingRpcError(error: { code?: string; message?: string } | null): Promise<boolean> {
  if (!error) return false;
  const message = error.message ?? "";
  return (
    error.code === "PGRST202" ||
    /could not find the function|schema cache/i.test(message)
  );
}

async function broadcastSharingState(sharingPaused: boolean): Promise<void> {
  try {
    // Prefer server-side broadcast on the private circle:<id>:sos channel
    // (migration 0030), which also respects per-circle sharing flags and resets
    // stale place_states when pausing.
    const { error } = await supabase.rpc("broadcast_my_sharing_state", {
      p_paused: sharingPaused,
    });
    if (!error) return;
    if (!(await isMissingRpcError(error))) return;

    const userId = await getCurrentUserId();
    if (!userId) return;
    const circles = await getMyCircles().catch(() => []);
    await Promise.allSettled(
      circles.map((circle) =>
        sendSharingStateBroadcast(circle.id, userId, sharingPaused)
      )
    );
  } catch {
    // Best-effort only.
  }
}

/**
 * Start the background location task if background permission is granted.
 * Safe to call repeatedly , no-ops when already running with current config.
 */
export function startBackgroundSharing(): Promise<void> {
  if (startSharingInFlight) return startSharingInFlight;
  startSharingInFlight = startBackgroundSharingInternal().finally(() => {
    startSharingInFlight = null;
  });
  return startSharingInFlight;
}

async function startBackgroundSharingInternal(): Promise<void> {
  if (AppState.currentState !== "active") return;
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== "granted") return;

    // BGeo shadow (Stage 1A): reconcile alongside the expo-location start.
    // No-ops unless the Dev shadow flag is on; reconcile itself re-checks
    // the sharing-pause flag fail-closed before starting anything.
    void reconcileBgeoShadow().catch(() => undefined);

    const already = await Location.hasStartedLocationUpdatesAsync(
      BACKGROUND_LOCATION_TASK
    ).catch(() => false);
    const savedVersion = await getLocationConfigVersion();
    const { mode } = await getSamplingState();
    const appliedMode = await getAppliedSamplingMode();
    // If the process died between evaluating a mode and applying the OS
    // profile, `already` is true but the running profile is stale. Re-apply.
    const needsStart =
      !already || savedVersion !== LOCATION_CONFIG_VERSION || appliedMode !== mode;
    if (!needsStart) return;

    await applySamplingProfile(mode);
  } catch (e) {
    console.warn("Background location start unavailable:", e);
  }
}

/** Stop the background location task (GPS + foreground notification off). */
export async function stopBackgroundSharing(): Promise<void> {
  await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
  // Privacy rule: paused (or signed out) stops the BGeo shadow engine in the
  // same instant, crash detection included. No-op when the shadow flag is off.
  await stopBgeoShadow().catch(() => undefined);
}

async function syncOnce(): Promise<boolean> {
  // Loop if the local choice changes while the request is in flight so the
  // last chosen state always wins.
  for (;;) {
    const paused = await getSharingPaused().catch(() => false);
    let broadcasted = false;
    try {
      const result = await writeServerSharingState(!paused);
      broadcasted = result.broadcasted;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      lastLocationSyncError = `Master toggle: ${msg}`;
      console.warn("syncSharingPausedToServer failed:", msg);
      await setSharingSyncPending(true).catch(() => undefined);
      return false;
    }

    const latestPaused = await getSharingPaused().catch(() => paused);
    if (latestPaused !== paused) continue;

    lastLocationSyncError = null;
    await setSharingSyncPending(false).catch(() => undefined);
    if (!broadcasted) {
      void broadcastSharingState(paused);
    }
    return true;
  }
}

let syncQueue: Promise<boolean> = Promise.resolve(true);

/**
 * Syncs the latest local pause choice to the server. Requests are serialized
 * so rapid pause/resume toggles cannot apply out of order.
 */
export function syncSharingPausedToServer(): Promise<boolean> {
  const run = syncQueue.catch(() => false).then(syncOnce);
  syncQueue = run;
  return run;
}

/** Retries a previously failed server sync (call on launch/focus/reconnect). */
export async function syncPendingSharingState(): Promise<boolean> {
  const [pendingMaster, pendingMetrics] = await Promise.all([
    getSharingSyncPending().catch(() => false),
    getMetricSharingSyncPending().catch(() => false),
  ]);
  const masterOk = pendingMaster
    ? await syncSharingPausedToServer().catch(() => false)
    : true;
  const metricsOk = pendingMetrics
    ? await syncMetricSharingToServer().catch(() => false)
    : true;
  const circlesOk = await syncPendingCircleSharing().catch(() => false);
  return masterOk && metricsOk && circlesOk;
}

let metricSyncQueue: Promise<boolean> = Promise.resolve(true);

function isMissingMetricColumnError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return /share_battery_enabled|share_speed_enabled|set_my_metric_sharing|column .* does not exist|database migration 0034/i.test(
    message
  );
}

async function writeServerMetricSharingState(
  shareBatteryEnabled: boolean,
  shareSpeedEnabled: boolean
): Promise<{ broadcasted: boolean }> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error("Not authenticated");

  const rpc = await supabase.rpc("set_my_metric_sharing", {
    p_share_battery: shareBatteryEnabled,
    p_share_speed: shareSpeedEnabled,
  });
  if (!rpc.error) {
    return { broadcasted: true };
  }

  if (await isMissingRpcError(rpc.error)) {
    throw new Error(
      "Battery & speed toggles require database migration 0034_battery_speed_sharing.sql."
    );
  }
  if (
    /share_battery_enabled|share_speed_enabled|column .* does not exist/i.test(
      rpc.error.message ?? ""
    )
  ) {
    throw new Error(
      "Battery & speed toggles require database migration 0034_battery_speed_sharing.sql."
    );
  }
  throw new Error(rpc.error.message);
}

async function syncMetricsOnce(): Promise<boolean> {
  for (;;) {
    const [batteryPaused, speedPaused, masterPaused] = await Promise.all([
      getBatterySharingPaused().catch(() => false),
      getSpeedSharingPaused().catch(() => false),
      getSharingPaused().catch(() => false),
    ]);
    let broadcasted = false;
    try {
      const result = await writeServerMetricSharingState(
        !batteryPaused,
        !speedPaused
      );
      broadcasted = result.broadcasted;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      lastMetricSyncError = msg;
      console.warn("syncMetricSharingToServer failed:", msg);
      if (isMissingMetricColumnError(e)) {
        // Schema mismatch until 0034 runs; clear stuck pending flag so the UI
        // reports the real reason once instead of looping on "Waiting to sync".
        await setMetricSharingSyncPending(false).catch(() => undefined);
        throw e instanceof Error ? e : new Error(msg);
      }
      await setMetricSharingSyncPending(true).catch(() => undefined);
      return false;
    }

    const [latestBatteryPaused, latestSpeedPaused] = await Promise.all([
      getBatterySharingPaused().catch(() => batteryPaused),
      getSpeedSharingPaused().catch(() => speedPaused),
    ]);
    if (
      latestBatteryPaused !== batteryPaused ||
      latestSpeedPaused !== speedPaused
    ) {
      continue;
    }

    lastMetricSyncError = null;
    await setMetricSharingSyncPending(false).catch(() => undefined);
    if (!broadcasted) {
      void broadcastSharingState(masterPaused);
    }
    return true;
  }
}

/** Serialized sync for battery & speed sharing toggles. */
export function syncMetricSharingToServer(): Promise<boolean> {
  const run = metricSyncQueue.catch(() => false).then(syncMetricsOnce);
  metricSyncQueue = run;
  return run;
}

/** Persists and syncs the global battery-sharing pause switch. */
export async function applyBatterySharingPaused(paused: boolean): Promise<boolean> {
  await setBatterySharingPaused(paused);
  return syncMetricSharingToServer();
}

/** Persists and syncs the global speed-sharing pause switch. */
export async function applySpeedSharingPaused(paused: boolean): Promise<boolean> {
  await setSpeedSharingPaused(paused);
  return syncMetricSharingToServer();
}

let circleSyncQueue: Promise<boolean> = Promise.resolve(true);

/** Loads per-circle sharing flags merged with any offline pending toggles. */
export async function getMyCircleSharing(): Promise<CircleSharingOption[]> {
  const pending = await getPendingCircleSharing().catch(
    () => ({} as Record<string, boolean>)
  );
  const { data, error } = await supabase.rpc("get_my_circle_sharing");
  if (!error) {
    const mapped: CircleSharingOption[] = ((data ?? []) as any[]).map((row) => ({
      circleId: String(row.circle_id),
      name: String(row.name ?? "Circle"),
      icon: String(row.icon ?? "family"),
      memberCount: Number(row.member_count ?? 0),
      locationSharingEnabled: row.location_sharing_enabled !== false,
    }));
    return mergePendingCircleSharing(mapped, pending);
  }

  if (await isMissingRpcError(error)) {
    const circles = await getMyCircles();
    return circles.map((c) => ({
      circleId: c.id,
      name: c.name,
      icon: c.icon,
      memberCount: c.memberCount,
      locationSharingEnabled: true,
    }));
  }

  throw new Error(error.message || "Could not load circle sharing settings.");
}

async function flushPendingCircleSharingOnce(): Promise<boolean> {
  const overrides = await getPendingCircleSharing().catch(
    () => ({} as Record<string, boolean>)
  );
  const entries = Object.entries(overrides);
  if (entries.length === 0) return true;

  const remaining: Record<string, boolean> = { ...overrides };
  let allOk = true;

  for (const [circleId, enabled] of entries) {
    const { error } = await supabase.rpc("set_my_circle_sharing", {
      p_circle_id: circleId,
      p_enabled: enabled,
    });
    if (!error) {
      delete remaining[circleId];
      continue;
    }
    const detail = [error.code, error.message].filter(Boolean).join(": ");
    console.warn("flushPendingCircleSharing failed:", detail);
    if (error.code === "42501" || (await isMissingRpcError(error))) {
      // Drop unrecoverable overrides (e.g. removed from circle) so queue never loops.
      delete remaining[circleId];
      continue;
    }
    lastLocationSyncError = `Circle toggle: ${detail || "request failed"}`;
    allOk = false;
  }

  if (allOk && !(await getSharingSyncPending().catch(() => false))) {
    lastLocationSyncError = null;
  }
  await setPendingCircleSharing(remaining).catch(() => undefined);
  return allOk;
}

export function syncPendingCircleSharing(): Promise<boolean> {
  const run = circleSyncQueue
    .catch(() => false)
    .then(flushPendingCircleSharingOnce);
  circleSyncQueue = run;
  return run;
}

/**
 * Updates whether this user shares location with a specific circle.
 * Drops local cached geofence state/events for that circle immediately when
 * disabled and persists an offline retry entry only if a transient/network error occurs.
 */
export function setMyCircleSharing(
  circleId: string,
  enabled: boolean
): Promise<{ synced: boolean; masterSharingEnabled: boolean }> {
  const run = circleSyncQueue
    .catch(() => false)
    .then(async () => {
      if (!enabled) {
        await clearLocalGeofenceForCircle(circleId).catch(() => undefined);
      }

      const { data, error } = await supabase.rpc("set_my_circle_sharing", {
        p_circle_id: circleId,
        p_enabled: enabled,
      });

      if (!error) {
        const latestPending = await getPendingCircleSharing().catch(
          () => ({} as Record<string, boolean>)
        );
        if (circleId in latestPending) {
          delete latestPending[circleId];
          await setPendingCircleSharing(latestPending).catch(() => undefined);
        }
        if (
          Object.keys(latestPending).length === 0 &&
          !(await getSharingSyncPending().catch(() => false))
        ) {
          lastLocationSyncError = null;
        }
        const masterEnabled =
          typeof (data as any)?.masterSharingEnabled === "boolean"
            ? (data as any).masterSharingEnabled
            : !(await getSharingPaused().catch(() => false));
        return { synced: true, masterSharingEnabled: masterEnabled };
      }

      const detail = [error.code, error.message].filter(Boolean).join(": ");
      console.warn("set_my_circle_sharing failed:", detail);

      if (await isMissingRpcError(error)) {
        const latestPending = await getPendingCircleSharing().catch(
          () => ({} as Record<string, boolean>)
        );
        if (circleId in latestPending) {
          delete latestPending[circleId];
          await setPendingCircleSharing(latestPending).catch(() => undefined);
        }
        throw new Error(
          "Per-circle sharing requires database migration 0030_per_circle_location_sharing.sql."
        );
      }

      if (error.code === "42501" || error.code === "22023") {
        const latestPending = await getPendingCircleSharing().catch(
          () => ({} as Record<string, boolean>)
        );
        if (circleId in latestPending) {
          delete latestPending[circleId];
          await setPendingCircleSharing(latestPending).catch(() => undefined);
        }
        throw new Error(
          error.message || "Could not update sharing for this circle."
        );
      }

      // Transient/network error: save override locally for automatic retry.
      lastLocationSyncError = `Circle toggle: ${detail || "request failed"}`;
      const currentPending = await getPendingCircleSharing().catch(
        () => ({} as Record<string, boolean>)
      );
      await setPendingCircleSharing({
        ...currentPending,
        [circleId]: enabled,
      }).catch(() => undefined);

      return {
        synced: false,
        masterSharingEnabled: !(await getSharingPaused().catch(() => false)),
      };
    });

  circleSyncQueue = run.then(
    (res) => res.synced,
    () => false
  );
  return run;
}

/**
 * Apply the user's pause-sharing choice:
 * - paused: drop this user's queued points, stop the background task
 * - resumed: restart the background task (if permission granted)
 *
 * Local state is persisted immediately; server sync is retried later if the
 * device is offline. Returns whether the server confirmed the new state.
 */
export async function applySharingPaused(
  paused: boolean,
  userId?: string | null
): Promise<boolean> {
  await setSharingPaused(paused);

  if (paused) {
    if (userId) {
      void clearOfflineQueueForUser(userId).catch(() => undefined);
    }
    void stopBackgroundSharing().catch(() => undefined);
    void resetLocalGeofenceForPause().catch(() => undefined);
    // Fire-and-forget: never block the UI switch on a separate health RPC.
    void reportDeviceHealth({ appState: "active", lastError: null }).catch(
      () => undefined
    );
  } else {
    void startBackgroundSharing().catch(() => undefined);
    void reportDeviceHealth({ appState: "active" }).catch(() => undefined);
  }

  return syncSharingPausedToServer();
}

/** Backwards-compatible helper: persists and syncs the enabled flag. */
export async function syncServerSharingEnabled(enabled: boolean): Promise<boolean> {
  await setSharingPaused(!enabled);
  await setSharingSyncPending(true).catch(() => undefined);
  return syncSharingPausedToServer();
}
