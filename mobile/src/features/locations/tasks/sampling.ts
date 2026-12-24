import {
  getLocalValue,
  runSerializedDatabaseTask,
  setLocalValueWithinTask,
  setLocalValue,
} from "@/lib/db";
import { haversineMeters } from "../utils/geo";
import { DEFAULT_SAMPLING_STATE, type SamplingMode, type SamplingState } from "./constants";
import type { LocationPoint } from "../types";

const SAMPLING_STATE_KEY = "samplingState";
const APPLIED_SAMPLING_MODE_KEY = "appliedSamplingMode";
const MOVING_SPEED_MPS = 1.5;
const DISPLACEMENT_TRIGGER_M = 40;
const STILL_CONFIRM_MS = 2 * 60 * 1000;

export async function getSamplingState(): Promise<SamplingState> {
  try {
    const raw = await getLocalValue(SAMPLING_STATE_KEY);
    if (!raw) return { ...DEFAULT_SAMPLING_STATE };
    const parsed = JSON.parse(raw) as Partial<SamplingState>;
    return {
      ...DEFAULT_SAMPLING_STATE,
      ...parsed,
      mode: parsed.mode === "stationary" ? "stationary" : "moving",
    };
  } catch {
    return { ...DEFAULT_SAMPLING_STATE };
  }
}

async function setSamplingStateWithinTask(state: SamplingState): Promise<void> {
  await setLocalValueWithinTask(SAMPLING_STATE_KEY, JSON.stringify(state));
}

/** The mode actually registered with the OS location task (may lag state). */
export async function getAppliedSamplingMode(): Promise<SamplingMode | null> {
  const value = await getLocalValue(APPLIED_SAMPLING_MODE_KEY);
  return value === "moving" || value === "stationary" ? value : null;
}

export async function setAppliedSamplingMode(mode: SamplingMode): Promise<void> {
  await setLocalValue(APPLIED_SAMPLING_MODE_KEY, mode);
}

/**
 * Hysteresis-based movement classifier. Returns the new mode when it should
 * switch (caller restarts the OS location task), otherwise null.
 *
 * - Enter moving: two consecutive moving fixes (speed > 1.5 m/s or > 40m
 *   displacement within 120s).
 * - Enter stationary: two minutes without a moving fix.
 */
export function nextSamplingState(
  previous: SamplingState,
  points: LocationPoint[]
): { state: SamplingState; changedTo: SamplingMode | null } {
  const initialMode = previous.mode;
  const state: SamplingState = { ...previous };

  for (const point of points) {
    const timestamp = point.recordedAt ? Date.parse(point.recordedAt) : Date.now();
    const t = Number.isFinite(timestamp) ? timestamp : Date.now();
    let movingSignal = false;

    if (typeof point.speed === "number" && Number.isFinite(point.speed) && point.speed >= 0) {
      movingSignal = point.speed > MOVING_SPEED_MPS;
    }

    if (state.lastLat != null && state.lastLng != null && state.lastAt != null) {
      const dtMs = t - state.lastAt;
      if (dtMs > 0 && dtMs <= 120_000) {
        const accuracy =
          typeof point.accuracy === "number" && Number.isFinite(point.accuracy) && point.accuracy > 0
            ? Math.min(point.accuracy, 50)
            : 0;
        // Ignore GPS jumps that are within the fix's own uncertainty.
        const threshold = Math.max(DISPLACEMENT_TRIGGER_M, accuracy * 2);
        const distance = haversineMeters(point.lat, point.lng, state.lastLat, state.lastLng);
        if (distance > threshold) movingSignal = true;
      }
    }

    if (state.mode === "moving") {
      if (movingSignal) {
        // One noisy fix must not reset the stationary timer indefinitely.
        // Two consecutive moving signals confirm the phone really is moving
        // and keep it in the moving profile.
        state.movingHits = Math.min(2, state.movingHits + 1);
        if (state.movingHits >= 2) state.stillSince = null;
      } else {
        state.movingHits = 0;
        if (state.stillSince == null) state.stillSince = t;
        if (t - state.stillSince >= STILL_CONFIRM_MS) {
          state.mode = "stationary";
          state.stillSince = null;
          state.movingHits = 0;
        }
      }
    } else {
      if (movingSignal) {
        state.movingHits += 1;
        if (state.movingHits >= 2) {
          state.mode = "moving";
          state.movingHits = 0;
          state.stillSince = null;
        }
      } else {
        state.movingHits = 0;
      }
    }

    state.lastLat = point.lat;
    state.lastLng = point.lng;
    state.lastAt = t;
  }

  return { state, changedTo: state.mode !== initialMode ? state.mode : null };
}

export async function evaluateSampling(points: LocationPoint[]): Promise<SamplingState> {
  return runSerializedDatabaseTask(async () => {
    const previous = await getSamplingState();
    if (points.length === 0) return previous;
    const { state } = nextSamplingState(previous, points);
    await setSamplingStateWithinTask(state);
    return state;
  });
}
