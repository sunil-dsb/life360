import { haversineMeters } from "../utils/geo";

/**
 * Pure, phone-side arrival/departure state machine.
 *
 * Rules (agreed product behaviour):
 * - Fixes with accuracy worse than 100 m are ignored for transitions.
 * - Arrived: 4 consecutive accurate fixes inside the entry boundary.
 * - Left: outside the exit boundary continuously for 2 minutes.
 * - Entry: distance <= radius + min(accuracy, 50 m).
 * - Exit: distance > radius * 1.25 + min(accuracy, 50 m).
 * - A quick pass-through counts as arrival (isPassThrough = true): either a
 *   short inside streak that exits, or a segment between two outside fixes
 *   that crosses the place.
 * - No valid fix for > 10 minutes silently re-baselines the current state
 *   (no arrival/left event after app kill, reboot, or long offline gaps).
 */

export const GEOFENCE_ACCURACY_LIMIT_METERS = 100;
export const GEOFENCE_ENTRY_ACCURACY_CAP_METERS = 50;
export const GEOFENCE_EXIT_RADIUS_MULTIPLIER = 1.25;
export const GEOFENCE_ARRIVAL_FIX_COUNT = 4;
export const GEOFENCE_DEPARTURE_MS = 2 * 60 * 1000;
export const GEOFENCE_GAP_RESET_MS = 10 * 60 * 1000;
export const GEOFENCE_MAX_PASS_THROUGH_SPEED_MPS = 70; // ~252 km/h

const EARTH_RADIUS_METERS = 6_371_000;
const METERS_PER_DEGREE = (Math.PI / 180) * EARTH_RADIUS_METERS;

export interface GeofencePlace {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
}

export interface GeofenceFix {
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  /** Epoch milliseconds. */
  recordedAt: number;
}

export interface PlaceGeofenceState {
  placeId: string;
  isInside: boolean;
  insideSince: number | null;
  /** Consecutive inside fixes while outside (0..3). */
  insideStreak: number;
  /** First outside-exit fix timestamp while confirmed inside. */
  outsideSince: number | null;
  lastFixAt: number | null;
  lastLat: number | null;
  lastLng: number | null;
  lastTransitionAt: number | null;
}

export interface GeofenceEvent {
  placeId: string;
  circleId: string;
  placeName: string;
  eventType: "arrived" | "left";
  /** Epoch milliseconds of the transition. */
  occurredAt: number;
  lat: number;
  lng: number;
  accuracy: number | null;
  isPassThrough: boolean;
}

export interface EvaluateResult {
  state: PlaceGeofenceState;
  event: GeofenceEvent | null;
}

export function createInitialGeofenceState(placeId: string): PlaceGeofenceState {
  return {
    placeId,
    isInside: false,
    insideSince: null,
    insideStreak: 0,
    outsideSince: null,
    lastFixAt: null,
    lastLat: null,
    lastLng: null,
    lastTransitionAt: null,
  };
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizedAccuracy(value: number | null | undefined): number {
  const accuracy = finiteOrNull(value);
  if (accuracy == null || accuracy < 0) return 0;
  return accuracy;
}

function eventAccuracy(value: number | null | undefined): number | null {
  const accuracy = finiteOrNull(value);
  if (accuracy == null || accuracy < 0 || accuracy >= 10000) return null;
  return accuracy;
}

function entryBoundaryMeters(place: GeofencePlace, accuracy: number): number {
  return place.radiusMeters + Math.min(accuracy, GEOFENCE_ENTRY_ACCURACY_CAP_METERS);
}

function exitBoundaryMeters(place: GeofencePlace, accuracy: number): number {
  return (
    place.radiusMeters * GEOFENCE_EXIT_RADIUS_MULTIPLIER +
    Math.min(accuracy, GEOFENCE_ENTRY_ACCURACY_CAP_METERS)
  );
}

function withFix(
  state: PlaceGeofenceState,
  fix: GeofenceFix,
  patch: Partial<PlaceGeofenceState> = {},
): PlaceGeofenceState {
  return {
    ...state,
    ...patch,
    lastFixAt: fix.recordedAt,
    lastLat: fix.lat,
    lastLng: fix.lng,
  };
}

function baseline(
  place: GeofencePlace,
  previous: PlaceGeofenceState | null,
  fix: GeofenceFix,
  inside: boolean,
): PlaceGeofenceState {
  return {
    placeId: place.id,
    isInside: inside,
    insideSince: inside ? fix.recordedAt : null,
    insideStreak: 0,
    outsideSince: null,
    lastFixAt: fix.recordedAt,
    lastLat: fix.lat,
    lastLng: fix.lng,
    lastTransitionAt: previous?.lastTransitionAt ?? null,
  };
}

export function isAccurateEnough(accuracy?: number | null): boolean {
  const value = finiteOrNull(accuracy);
  if (value == null || value < 0) return true;
  return value <= GEOFENCE_ACCURACY_LIMIT_METERS;
}

/**
 * True when the straight segment a -> b passes through a circle. Uses a local
 * equirectangular projection around the circle center (accurate at place
 * radii; avoids trig edge cases).
 */
export function segmentIntersectsCircle(args: {
  aLat: number;
  aLng: number;
  bLat: number;
  bLng: number;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
}): boolean {
  const { aLat, aLng, bLat, bLng, centerLat, centerLng, radiusMeters } = args;
  if (!(radiusMeters > 0)) return false;
  const cosLat = Math.max(Math.cos((centerLat * Math.PI) / 180), 0.01);
  const ax = (aLng - centerLng) * METERS_PER_DEGREE * cosLat;
  const ay = (aLat - centerLat) * METERS_PER_DEGREE;
  const bx = (bLng - centerLng) * METERS_PER_DEGREE * cosLat;
  const by = (bLat - centerLat) * METERS_PER_DEGREE;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 0) return false;

  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq));
  const px = ax + t * dx;
  const py = ay + t * dy;
  return px * px + py * py <= radiusMeters * radiusMeters;
}

export function evaluatePlaceGeofence(
  place: GeofencePlace,
  previous: PlaceGeofenceState | null,
  fix: GeofenceFix,
): EvaluateResult {
  const accuracy = normalizedAccuracy(fix.accuracy);
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng) || !(place.radiusMeters > 0)) {
    return { state: previous ?? createInitialGeofenceState(place.id), event: null };
  }
  if (
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lng) ||
    !Number.isFinite(fix.recordedAt)
  ) {
    return { state: previous ?? createInitialGeofenceState(place.id), event: null };
  }
  if (!isAccurateEnough(fix.accuracy)) {
    return { state: previous ?? createInitialGeofenceState(place.id), event: null };
  }

  const distance = haversineMeters(fix.lat, fix.lng, place.lat, place.lng);
  const entry = entryBoundaryMeters(place, accuracy);
  const exit = exitBoundaryMeters(place, accuracy);
  const insideEntry = distance <= entry;
  const outsideExit = distance > exit;

  // First observation (or an ignored-accuracy placeholder row) is a silent
  // baseline.
  if (!previous || previous.lastFixAt == null) {
    return { state: baseline(place, previous, fix, insideEntry), event: null };
  }

  // Long gap: re-baseline silently instead of firing a stale transition.
  if (
    previous.lastFixAt != null &&
    fix.recordedAt - previous.lastFixAt > GEOFENCE_GAP_RESET_MS
  ) {
    return { state: baseline(place, previous, fix, insideEntry), event: null };
  }

  // Ignore duplicate/out-of-order fixes so timers never move backwards.
  if (previous.lastFixAt != null && fix.recordedAt <= previous.lastFixAt) {
    return { state: previous, event: null };
  }

  if (previous.isInside) {
    if (!outsideExit) {
      return {
        state: withFix(previous, fix, {
          isInside: true,
          insideStreak: 0,
          outsideSince: null,
        }),
        event: null,
      };
    }

    if (previous.outsideSince == null) {
      return {
        state: withFix(previous, fix, {
          isInside: true,
          insideStreak: 0,
          outsideSince: fix.recordedAt,
        }),
        event: null,
      };
    }

    if (fix.recordedAt - previous.outsideSince >= GEOFENCE_DEPARTURE_MS) {
      return {
        state: withFix(previous, fix, {
          isInside: false,
          insideSince: null,
          insideStreak: 0,
          outsideSince: null,
          lastTransitionAt: fix.recordedAt,
        }),
        event: {
          placeId: place.id,
          circleId: place.circleId,
          placeName: place.name,
          eventType: "left",
          occurredAt: fix.recordedAt,
          lat: fix.lat,
          lng: fix.lng,
          accuracy: eventAccuracy(fix.accuracy),
          isPassThrough: false,
        },
      };
    }

    return {
      state: withFix(previous, fix, {
        isInside: true,
        insideStreak: 0,
        outsideSince: previous.outsideSince,
      }),
      event: null,
    };
  }

  // Confirmed outside.
  if (insideEntry) {
    const streak = previous.insideStreak + 1;
    if (streak >= GEOFENCE_ARRIVAL_FIX_COUNT) {
      return {
        state: withFix(previous, fix, {
          isInside: true,
          insideSince: fix.recordedAt,
          insideStreak: 0,
          outsideSince: null,
          lastTransitionAt: fix.recordedAt,
        }),
        event: {
          placeId: place.id,
          circleId: place.circleId,
          placeName: place.name,
          eventType: "arrived",
          occurredAt: fix.recordedAt,
          lat: fix.lat,
          lng: fix.lng,
          accuracy: eventAccuracy(fix.accuracy),
          isPassThrough: false,
        },
      };
    }

    return {
      state: withFix(previous, fix, {
        isInside: false,
        insideStreak: streak,
        outsideSince: null,
      }),
      event: null,
    };
  }

  // A short inside streak that leaves the exit boundary counts as a quick
  // pass-through arrival, unless the jump is implausibly fast GPS noise.
  if (previous.insideStreak > 0 && outsideExit) {
    const dtSeconds =
      previous.lastFixAt != null ? (fix.recordedAt - previous.lastFixAt) / 1000 : Infinity;
    const movedMeters =
      previous.lastLat != null && previous.lastLng != null
        ? haversineMeters(previous.lastLat, previous.lastLng, fix.lat, fix.lng)
        : Infinity;
    const plausibleMovement =
      dtSeconds > 0 &&
      movedMeters / dtSeconds <= GEOFENCE_MAX_PASS_THROUGH_SPEED_MPS;

    if (plausibleMovement) {
      const occurredAt = previous.lastFixAt ?? fix.recordedAt;
      const eventLat = previous.lastLat ?? fix.lat;
      const eventLng = previous.lastLng ?? fix.lng;
      return {
        state: withFix(previous, fix, {
          isInside: true,
          insideSince: occurredAt,
          insideStreak: 0,
          outsideSince: fix.recordedAt,
          lastTransitionAt: occurredAt,
        }),
        event: {
          placeId: place.id,
          circleId: place.circleId,
          placeName: place.name,
          eventType: "arrived",
          occurredAt,
          lat: eventLat,
          lng: eventLng,
          accuracy: eventAccuracy(fix.accuracy),
          isPassThrough: true,
        },
      };
    }
  }

  // Two outside fixes with the path crossing the circle = drive-through.
  if (
    previous.insideStreak === 0 &&
    previous.lastFixAt != null &&
    previous.lastLat != null &&
    previous.lastLng != null
  ) {
    const dtSeconds = (fix.recordedAt - previous.lastFixAt) / 1000;
    const movedMeters = haversineMeters(
      previous.lastLat,
      previous.lastLng,
      fix.lat,
      fix.lng,
    );
    const previousDistance = haversineMeters(
      previous.lastLat,
      previous.lastLng,
      place.lat,
      place.lng,
    );
    const speedMps = dtSeconds > 0 ? movedMeters / dtSeconds : Infinity;
    const crossed =
      dtSeconds > 0 &&
      speedMps <= GEOFENCE_MAX_PASS_THROUGH_SPEED_MPS &&
      previousDistance > entry &&
      segmentIntersectsCircle({
        aLat: previous.lastLat,
        aLng: previous.lastLng,
        bLat: fix.lat,
        bLng: fix.lng,
        centerLat: place.lat,
        centerLng: place.lng,
        radiusMeters: place.radiusMeters,
      });

    if (crossed) {
      return {
        state: withFix(previous, fix, {
          isInside: true,
          insideSince: fix.recordedAt,
          insideStreak: 0,
          outsideSince: outsideExit ? fix.recordedAt : null,
          lastTransitionAt: fix.recordedAt,
        }),
        event: {
          placeId: place.id,
          circleId: place.circleId,
          placeName: place.name,
          eventType: "arrived",
          occurredAt: fix.recordedAt,
          lat: fix.lat,
          lng: fix.lng,
          accuracy: eventAccuracy(fix.accuracy),
          isPassThrough: true,
        },
      };
    }
  }

  return {
    state: withFix(previous, fix, {
      isInside: false,
      insideStreak: 0,
      outsideSince: null,
    }),
    event: null,
  };
}
