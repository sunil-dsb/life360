/**
 * Turns raw location_history points for one day into a human-readable story:
 * stops (places where the member stayed) connected by trips and data gaps.
 *
 * The input is expected to be every recorded point for the local day, which
 * can be thousands of rows from dense 3-second sampling. Everything here is
 * linear in the number of points apart from route simplification, which is
 * guarded by a radial pre-pass so it stays fast on large days.
 */

import type { HistoryPoint } from "../types";
import { haversineMeters } from "../utils/geo";

export type LngLat = [number, number];
export type LngLatBounds = [number, number, number, number];

export type SavedPlaceLite = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
};

export type HistoryStopItem = {
  kind: "stop";
  id: string;
  /** 1-based chronological stop number shown on the map and timeline. */
  index: number;
  /** Marker position. Saved places use their saved coordinate, others the median fix. */
  lat: number;
  lng: number;
  entryLat: number;
  entryLng: number;
  exitLat: number;
  exitLng: number;
  startedAt: string;
  endedAt: string;
  startedMs: number;
  endedMs: number;
  pointCount: number;
  placeId: string | null;
  placeName: string | null;
  /** True when this is the last item of the day (no recorded departure). */
  isFinal: boolean;
};

export type HistoryTripItem = {
  kind: "trip";
  id: string;
  startedAt: string;
  endedAt: string;
  startedMs: number;
  endedMs: number;
  durationMs: number;
  distanceMeters: number;
  /** Simplified [lng, lat] route for the map. */
  path: LngLat[];
  fromStopId: string | null;
  toStopId: string | null;
  /** A whole movement-only session with no stop at either end. */
  standalone: boolean;
};

export type HistoryGapItem = {
  kind: "gap";
  id: string;
  startedAt: string;
  endedAt: string;
  startedMs: number;
  endedMs: number;
  durationMs: number;
  from: LngLat;
  to: LngLat;
};

export type HistoryItem = HistoryStopItem | HistoryTripItem | HistoryGapItem;

export type DayStory = {
  items: HistoryItem[];
  stops: HistoryStopItem[];
  trips: HistoryTripItem[];
  gaps: HistoryGapItem[];
  totalDistanceMeters: number;
  pointCount: number;
  firstAt: string | null;
  lastAt: string | null;
  bounds: LngLatBounds | null;
  fitKey: string;
  hasData: boolean;
};

/** No points for this long is presented as a gap, never joined by a route. */
export const HISTORY_GAP_MS = 20 * 60_000;
/** Shorter pauses are treated as part of a trip (traffic lights, corners). */
export const MIN_STOP_DURATION_MS = 3 * 60_000;
const DEFAULT_STOP_RADIUS_M = 100;
const EXIT_TOLERANCE_MIN_M = 35;
const EXIT_TOLERANCE_RATIO = 0.2;
const SAVED_PLACE_MIN_RADIUS_M = 50;
const SAVED_PLACE_MAX_RADIUS_M = 2000;
const RADIAL_THIN_METERS = 8;
const PATH_SIMPLIFY_METERS = 6;
const MIN_TRIP_METERS = 20;

type WorkingPoint = {
  lat: number;
  lng: number;
  ms: number;
};

type RawStay = {
  startIdx: number;
  endIdx: number;
  centerLat: number;
  centerLng: number;
  entry: WorkingPoint;
  exit: WorkingPoint;
  placeId: string | null;
  placeName: string | null;
  points: WorkingPoint[];
};

function emptyStory(): DayStory {
  return {
    items: [],
    stops: [],
    trips: [],
    gaps: [],
    totalDistanceMeters: 0,
    pointCount: 0,
    firstAt: null,
    lastAt: null,
    bounds: null,
    fitKey: "empty",
    hasData: false,
  };
}

function clampRadius(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_STOP_RADIUS_M;
  return Math.max(SAVED_PLACE_MIN_RADIUS_M, Math.min(SAVED_PLACE_MAX_RADIUS_M, value));
}

function matchSavedPlace(
  point: WorkingPoint,
  places: SavedPlaceLite[],
): SavedPlaceLite | null {
  let best: SavedPlaceLite | null = null;
  let bestDistance = Infinity;
  for (const place of places) {
    if (
      !Number.isFinite(place.lat) ||
      !Number.isFinite(place.lng) ||
      !Number.isFinite(place.radiusMeters)
    ) {
      continue;
    }
    const radius = clampRadius(place.radiusMeters);
    const distance = haversineMeters(point.lat, point.lng, place.lat, place.lng);
    if (distance <= radius && distance < bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Tries to grow a stay starting at `startIdx`. Returns null when the member
 * did not stay long enough, letting the caller treat the point as movement.
 */
function growStay(
  points: WorkingPoint[],
  startIdx: number,
  places: SavedPlaceLite[],
): RawStay | null {
  const seed = points[startIdx];
  const place = matchSavedPlace(seed, places);
  const centerLat = place ? place.lat : seed.lat;
  const centerLng = place ? place.lng : seed.lng;
  const radius = place ? clampRadius(place.radiusMeters) : DEFAULT_STOP_RADIUS_M;
  const exitRadius = radius + Math.max(EXIT_TOLERANCE_MIN_M, radius * EXIT_TOLERANCE_RATIO);

  let lastInsideIdx = startIdx;
  let outsideStart = -1;
  let outsideCount = 0;

  for (let j = startIdx + 1; j < points.length; j += 1) {
    const previous = points[j - 1];
    const current = points[j];
    // Defensive: sessions are already split on gaps, but never grow across one.
    if (current.ms - previous.ms > HISTORY_GAP_MS) break;

    const distance = haversineMeters(centerLat, centerLng, current.lat, current.lng);
    if (distance <= exitRadius) {
      lastInsideIdx = j;
      outsideStart = -1;
      outsideCount = 0;
      continue;
    }

    if (outsideStart < 0) outsideStart = j;
    outsideCount = j - outsideStart + 1;
    const msSinceInside = current.ms - points[lastInsideIdx].ms;
    const farAway = distance > radius + 500;

    // One noisy fix outside the circle does not end a stay; sustained
    // movement outside does.
    if (outsideCount >= 2 || msSinceInside > 2 * 60_000 || farAway) break;
  }

  if (lastInsideIdx === startIdx) return null;
  const startedMs = seed.ms;
  const endedMs = points[lastInsideIdx].ms;
  if (endedMs - startedMs < MIN_STOP_DURATION_MS) return null;

  const stayPoints = points.slice(startIdx, lastInsideIdx + 1);
  const center = place
    ? { lat: place.lat, lng: place.lng }
    : {
        lat: median(stayPoints.map((p) => p.lat)),
        lng: median(stayPoints.map((p) => p.lng)),
      };

  return {
    startIdx,
    endIdx: lastInsideIdx,
    centerLat: center.lat,
    centerLng: center.lng,
    entry: points[startIdx],
    exit: points[lastInsideIdx],
    placeId: place?.id ?? null,
    placeName: place?.name ?? null,
    points: stayPoints,
  };
}

function detectStays(points: WorkingPoint[], places: SavedPlaceLite[]): RawStay[] {
  const stays: RawStay[] = [];
  let i = 0;
  while (i < points.length) {
    const stay = growStay(points, i, places);
    if (stay) {
      stays.push(stay);
      i = stay.endIdx + 1;
    } else {
      i += 1;
    }
  }
  return stays;
}

/** Drops points closer than `minMeters` to the previously kept point. */
function thinPath(path: LngLat[], minMeters: number): LngLat[] {
  if (path.length <= 2) return path;
  const kept: LngLat[] = [path[0]];
  for (let i = 1; i < path.length - 1; i += 1) {
    const prev = kept[kept.length - 1];
    const point = path[i];
    if (haversineMeters(prev[1], prev[0], point[1], point[0]) >= minMeters) {
      kept.push(point);
    }
  }
  kept.push(path[path.length - 1]);
  return kept;
}

/**
 * Iterative Ramer-Douglas-Peucker simplification. Iterative so a long, noisy
 * day can never overflow the JS call stack.
 */
export function simplifyPath(path: LngLat[], epsilonMeters: number): LngLat[] {
  const n = path.length;
  if (n <= 2) return path;

  const meanLat = path.reduce((sum, [, lat]) => sum + lat, 0) / n;
  const metersPerLng = 111_320 * Math.max(0.01, Math.cos((meanLat * Math.PI) / 180));
  const metersPerLat = 110_540;
  const xs = path.map(([lng]) => lng * metersPerLng);
  const ys = path.map(([, lat]) => lat * metersPerLat);

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];

  while (stack.length > 0) {
    const [start, end] = stack.pop() as [number, number];
    if (end - start < 2) continue;

    const ax = xs[start];
    const ay = ys[start];
    const dx = xs[end] - ax;
    const dy = ys[end] - ay;
    const lengthSq = dx * dx + dy * dy;

    let maxDistSq = 0;
    let maxIndex = -1;
    for (let i = start + 1; i < end; i += 1) {
      const px = xs[i];
      const py = ys[i];
      let t = 0;
      if (lengthSq > 0) {
        t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
        t = Math.max(0, Math.min(1, t));
      }
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIndex = i;
      }
    }

    if (maxIndex >= 0 && Math.sqrt(maxDistSq) > epsilonMeters) {
      keep[maxIndex] = 1;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }

  const result: LngLat[] = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) result.push(path[i]);
  }
  return result;
}

export function pathDistanceMeters(path: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += haversineMeters(
      path[i - 1][1],
      path[i - 1][0],
      path[i][1],
      path[i][0],
    );
  }
  return total;
}

function samePoint(a: LngLat, b: LngLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
}

type TripEndpoints = {
  prevStop: HistoryStopItem | null;
  nextStop: HistoryStopItem | null;
};

function buildTrip(
  id: string,
  movement: WorkingPoint[],
  endpoints: TripEndpoints,
  startedMs: number,
  endedMs: number,
): HistoryTripItem | null {
  const { prevStop, nextStop } = endpoints;
  if (endedMs <= startedMs) return null;

  const raw: LngLat[] = [];
  const add = (lat: number, lng: number) => {
    const next: LngLat = [lng, lat];
    if (raw.length === 0 || !samePoint(raw[raw.length - 1], next)) raw.push(next);
  };

  if (prevStop) add(prevStop.exitLat, prevStop.exitLng);
  for (const point of movement) add(point.lat, point.lng);
  if (nextStop) add(nextStop.entryLat, nextStop.entryLng);

  if (raw.length < 2) return null;

  const thinned = thinPath(raw, RADIAL_THIN_METERS);
  const simplified = simplifyPath(thinned, PATH_SIMPLIFY_METERS);
  const path = simplified.length >= 2 ? simplified : raw;
  const distance = pathDistanceMeters(path);
  if (distance < MIN_TRIP_METERS) return null;

  return {
    kind: "trip",
    id,
    startedAt: new Date(startedMs).toISOString(),
    endedAt: new Date(endedMs).toISOString(),
    startedMs,
    endedMs,
    durationMs: endedMs - startedMs,
    distanceMeters: Math.round(distance),
    path,
    fromStopId: prevStop?.id ?? null,
    toStopId: nextStop?.id ?? null,
    standalone: !prevStop && !nextStop,
  };
}

export function buildDayStory(
  history: HistoryPoint[],
  places: SavedPlaceLite[] = [],
): DayStory {
  const valid: WorkingPoint[] = [];
  for (const point of history) {
    if (
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      Math.abs(point.lat) > 90 ||
      Math.abs(point.lng) > 180
    ) {
      continue;
    }
    const ms = Date.parse(point.recordedAt);
    if (!Number.isFinite(ms)) continue;
    valid.push({ lat: point.lat, lng: point.lng, ms });
  }
  if (valid.length === 0) return emptyStory();

  valid.sort((a, b) => a.ms - b.ms);

  // Split into contiguous sessions separated by long data gaps.
  const sessions: WorkingPoint[][] = [];
  const boundaries: { from: WorkingPoint; to: WorkingPoint }[] = [];
  let session: WorkingPoint[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const previous = valid[i - 1];
    const current = valid[i];
    if (current.ms - previous.ms > HISTORY_GAP_MS) {
      sessions.push(session);
      boundaries.push({ from: previous, to: current });
      session = [current];
    } else {
      session.push(current);
    }
  }
  sessions.push(session);

  const items: HistoryItem[] = [];
  const stops: HistoryStopItem[] = [];
  const trips: HistoryTripItem[] = [];
  const gaps: HistoryGapItem[] = [];
  let stopCounter = 0;
  let tripCounter = 0;
  let gapCounter = 0;

  const pushTrip = (
    movement: WorkingPoint[],
    endpoints: TripEndpoints,
    startedMs: number,
    endedMs: number,
  ) => {
    tripCounter += 1;
    const trip = buildTrip(`trip-${tripCounter}`, movement, endpoints, startedMs, endedMs);
    if (!trip) {
      tripCounter -= 1;
      return null;
    }
    trips.push(trip);
    items.push(trip);
    return trip;
  };

  for (let s = 0; s < sessions.length; s += 1) {
    if (s > 0) {
      gapCounter += 1;
      const boundary = boundaries[s - 1];
      const gap: HistoryGapItem = {
        kind: "gap",
        id: `gap-${gapCounter}`,
        startedAt: new Date(boundary.from.ms).toISOString(),
        endedAt: new Date(boundary.to.ms).toISOString(),
        startedMs: boundary.from.ms,
        endedMs: boundary.to.ms,
        durationMs: boundary.to.ms - boundary.from.ms,
        from: [boundary.from.lng, boundary.from.lat],
        to: [boundary.to.lng, boundary.to.lat],
      };
      gaps.push(gap);
      items.push(gap);
    }

    const points = sessions[s];
    const stays = detectStays(points, places);
    const sessionStops: HistoryStopItem[] = stays.map((stay) => {
      stopCounter += 1;
      const stop: HistoryStopItem = {
        kind: "stop",
        id: `stop-${stopCounter}`,
        index: stopCounter,
        lat: stay.centerLat,
        lng: stay.centerLng,
        entryLat: stay.entry.lat,
        entryLng: stay.entry.lng,
        exitLat: stay.exit.lat,
        exitLng: stay.exit.lng,
        startedAt: new Date(stay.entry.ms).toISOString(),
        endedAt: new Date(stay.exit.ms).toISOString(),
        startedMs: stay.entry.ms,
        endedMs: stay.exit.ms,
        pointCount: stay.points.length,
        placeId: stay.placeId,
        placeName: stay.placeName,
        isFinal: false,
      };
      stops.push(stop);
      return stop;
    });

    if (stays.length === 0) {
      if (points.length >= 2) {
        pushTrip(
          points,
          { prevStop: null, nextStop: null },
          points[0].ms,
          points[points.length - 1].ms,
        );
      }
      continue;
    }

    // Movement before the first stay in this session.
    const leading = points.slice(0, stays[0].startIdx);
    if (leading.length > 0) {
      pushTrip(
        leading,
        { prevStop: null, nextStop: sessionStops[0] },
        leading[0].ms,
        sessionStops[0].startedMs,
      );
    }

    for (let k = 0; k < stays.length; k += 1) {
      const stop = sessionStops[k];
      items.push(stop);

      if (k < stays.length - 1) {
        const nextStay = stays[k + 1];
        const nextStop = sessionStops[k + 1];
        const movement = points.slice(stays[k].endIdx + 1, nextStay.startIdx);
        pushTrip(
          movement,
          { prevStop: stop, nextStop },
          stop.endedMs,
          nextStop.startedMs,
        );
      }
    }

    // Movement after the last stay in this session.
    const lastStay = stays[stays.length - 1];
    const trailing = points.slice(lastStay.endIdx + 1);
    if (trailing.length > 0) {
      const lastStop = sessionStops[sessionStops.length - 1];
      pushTrip(
        trailing,
        { prevStop: lastStop, nextStop: null },
        lastStop.endedMs,
        trailing[trailing.length - 1].ms,
      );
    }
  }

  const lastItem = items[items.length - 1];
  if (lastItem?.kind === "stop") {
    lastItem.isFinal = true;
  }

  let totalDistanceMeters = 0;
  for (const trip of trips) totalDistanceMeters += trip.distanceMeters;

  // Bounds include markers, routes and gap endpoints.
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  const include = (lng: number, lat: number) => {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  };
  for (const item of items) {
    if (item.kind === "stop") {
      include(item.lng, item.lat);
      include(item.entryLng, item.entryLat);
      include(item.exitLng, item.exitLat);
    } else if (item.kind === "trip") {
      for (const [lng, lat] of item.path) include(lng, lat);
    } else {
      include(item.from[0], item.from[1]);
      include(item.to[0], item.to[1]);
    }
  }

  const hasBounds = Number.isFinite(minLng);
  const bounds: LngLatBounds | null = hasBounds
    ? [minLng, minLat, maxLng, maxLat]
    : null;
  const first = valid[0];
  const last = valid[valid.length - 1];

  return {
    items,
    stops,
    trips,
    gaps,
    totalDistanceMeters,
    pointCount: valid.length,
    firstAt: new Date(first.ms).toISOString(),
    lastAt: new Date(last.ms).toISOString(),
    bounds,
    fitKey: [
      first.ms,
      last.ms,
      valid.length,
      stops.length,
      trips.length,
      bounds ? bounds.map((value) => value.toFixed(5)).join(",") : "no-bounds",
    ].join(":"),
    hasData: true,
  };
}
