/**
 * Foreground write cadence for location_history.
 *
 * The map watcher still samples every 3s for a smooth live pin and local
 * geofence detection, but only the latest point is persisted/uploaded:
 * - moving: one point every 30s
 * - not moving: one point every 60s
 *
 * Background cadence lives in tasks/backgroundLocation.ts (30s moving,
 * 60s stationary).
 */
export const FOREGROUND_MOVING_WRITE_INTERVAL_MS = 30_000;
export const FOREGROUND_STATIONARY_WRITE_INTERVAL_MS = 60_000;

export type ForegroundWriteMode = "moving" | "stationary";

export function foregroundWriteIntervalMs(mode: ForegroundWriteMode): number {
  return mode === "moving"
    ? FOREGROUND_MOVING_WRITE_INTERVAL_MS
    : FOREGROUND_STATIONARY_WRITE_INTERVAL_MS;
}

/**
 * True when enough time has passed since the last accepted point. A missing,
 * non-finite, or future timestamp is accepted immediately so clock changes or
 * a stale local value cannot block uploads indefinitely.
 */
export function shouldWriteForegroundPoint(args: {
  mode: ForegroundWriteMode;
  nowMs: number;
  lastCapturedAtMs: number | null | undefined;
}): boolean {
  const { mode, nowMs, lastCapturedAtMs } = args;
  if (
    lastCapturedAtMs == null ||
    !Number.isFinite(lastCapturedAtMs) ||
    !Number.isFinite(nowMs)
  ) {
    return true;
  }

  const elapsedMs = nowMs - lastCapturedAtMs;
  if (elapsedMs < 0) return true;

  return elapsedMs >= foregroundWriteIntervalMs(mode);
}
