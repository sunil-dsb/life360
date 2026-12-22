/**
 * Turns raw location_history points for a day into GeoJSON pin features.
 *
 * A day of 3-second sampling can hold tens of thousands of points, many at
 * the same spot (one per minute while stationary). Each pin stands for all
 * points collected within ~50 m of the first point during the same
 * time-of-day bucket, so GPS jitter around one place becomes one pin instead
 * of a handful of near-duplicate pins.
 *
 * Dense days also contain a cluster for every block along a commute. Those
 * transient pass-through clusters would turn the pins into a dotted route,
 * so they are dropped when the day has enough samples; pins where the member
 * actually dwelled are kept. Sparse days keep every cluster so a handful of
 * single fixes still shows up.
 */

import type { HistoryPoint } from "../types";
import { haversineMeters } from "../utils/geo";
import {
  TIME_OF_DAY_ORDER,
  timeOfDayForMs,
  type TimeOfDayKey,
} from "./timeOfDay";

export interface HistoryPinProps {
  id: string;
  bucket: TimeOfDayKey;
  /** Raw points collapsed into this pin. */
  count: number;
  /** Earliest and latest timestamps among the collapsed points. */
  firstAt: string;
  lastAt: string;
  /** Ascending draw order (later pins painted last). */
  order: number;
  [key: string]: string | number;
}

export type HistoryPinFeature = GeoJSON.Feature<GeoJSON.Point, HistoryPinProps>;
export type HistoryPinCollection = GeoJSON.FeatureCollection<
  GeoJSON.Point,
  HistoryPinProps
>;
export type LngLatBoundsTuple = [number, number, number, number];

export interface HistoryPin {
  id: string;
  bucket: TimeOfDayKey;
  count: number;
  firstMs: number;
  lastMs: number;
  order: number;
  lat: number;
  lng: number;
  /** Latest valid battery percentage among the collapsed points. */
  batteryLevel: number | null;
  /** Charging state at the latest point that reported it. */
  isCharging: boolean | null;
  /** Mean reported GPS speed (m/s) among points that had one. */
  avgSpeedMps: number | null;
  /** Mean reported GPS accuracy (m) among points that had one. */
  avgAccuracyMeters: number | null;
}

export interface HistoryPinData {
  collection: HistoryPinCollection;
  /** Flattened pins with coordinates, indexed like the collection. */
  pins: HistoryPin[];
  pinCount: number;
  totalPoints: number;
  bucketPointCounts: Record<TimeOfDayKey, number>;
  bucketPinCounts: Record<TimeOfDayKey, number>;
  /** [west, south, east, north] of the pins, or null when there are no pins. */
  bounds: LngLatBoundsTuple | null;
  center: [number, number] | null;
  /** Stable key describing the current pin set (for camera refits). */
  fitKey: string;
}

/** Points within this distance of a cluster's first point join the pin. */
const CLUSTER_RADIUS_METERS = 50;
const GRID_CELL_METERS = 50;
const METERS_PER_DEG_LAT = 111_320;
/** Days at or above this many samples are treated as dense movement days. */
const DENSE_DAY_MIN_POINTS = 30;
/** A cluster occupied at least this long is a real stop, not pass-through. */
const MIN_PIN_DWELL_MS = 120_000;

function emptyBucketRecord<T>(value: () => T): Record<TimeOfDayKey, T> {
  const record = {} as Record<TimeOfDayKey, T>;
  for (const key of TIME_OF_DAY_ORDER) record[key] = value();
  return record;
}

function gridCell(lat: number, lng: number): [number, number] {
  const latStep = GRID_CELL_METERS / METERS_PER_DEG_LAT;
  const latIdx = Math.round(lat / latStep);
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lngStep = latStep / cosLat;
  const lngIdx = Math.round(lng / lngStep);
  return [latIdx, lngIdx];
}

function validNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function validSpeed(value: unknown): number | null {
  const n = validNumber(value);
  return n != null && n >= 0 && n < 200 ? n : null;
}

function validAccuracy(value: unknown): number | null {
  const n = validNumber(value);
  return n != null && n >= 0 && n < 10000 ? n : null;
}

interface ClusterAccumulator {
  id: string;
  bucket: TimeOfDayKey;
  seedLat: number;
  seedLng: number;
  count: number;
  firstMs: number;
  lastMs: number;
  lat: number;
  lng: number;
  batteryLevel: number | null;
  isCharging: boolean | null;
  speedSum: number;
  speedCount: number;
  accuracySum: number;
  accuracyCount: number;
}

interface ValidPoint {
  lat: number;
  lng: number;
  ms: number;
  batteryLevel: number | null;
  isCharging: boolean | null;
  speedMps: number | null;
  accuracyMeters: number | null;
}

export function buildHistoryPins(points: HistoryPoint[]): HistoryPinData {
  const bucketPointCounts = emptyBucketRecord(() => 0);
  const bucketPinCounts = emptyBucketRecord(() => 0);

  const valid: ValidPoint[] = [];
  for (const point of points) {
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
    const battery = validNumber(point.batteryLevel);
    valid.push({
      lat: point.lat,
      lng: point.lng,
      ms,
      batteryLevel:
        battery != null && battery >= 0 && battery <= 100
          ? Math.round(battery)
          : null,
      isCharging: typeof point.isCharging === "boolean" ? point.isCharging : null,
      speedMps: validSpeed(point.speedMps),
      accuracyMeters: validAccuracy(point.accuracyMeters),
    });
  }
  valid.sort((a, b) => a.ms - b.ms);

  const totalPoints = valid.length;
  const clusters: ClusterAccumulator[] = [];
  const grid = new Map<string, ClusterAccumulator[]>();
  let clusterCounter = 0;

  for (const point of valid) {
    const bucket = timeOfDayForMs(point.ms);
    bucketPointCounts[bucket] += 1;

    const [latIdx, lngIdx] = gridCell(point.lat, point.lng);
    let best: ClusterAccumulator | null = null;
    let bestDistance = Infinity;

    // A seed within 50 m can only sit in this cell or one of its 8 neighbours.
    for (let dLat = -1; dLat <= 1; dLat += 1) {
      for (let dLng = -1; dLng <= 1; dLng += 1) {
        const candidates = grid.get(`${bucket}:${latIdx + dLat}:${lngIdx + dLng}`);
        if (!candidates) continue;
        for (const candidate of candidates) {
          const distance = haversineMeters(
            candidate.seedLat,
            candidate.seedLng,
            point.lat,
            point.lng,
          );
          if (distance <= CLUSTER_RADIUS_METERS && distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
          }
        }
      }
    }

    if (best) {
      best.count += 1;
      if (point.ms < best.firstMs) best.firstMs = point.ms;
      if (point.batteryLevel != null) best.batteryLevel = point.batteryLevel;
      if (point.isCharging != null) best.isCharging = point.isCharging;
      if (point.speedMps != null) {
        best.speedSum += point.speedMps;
        best.speedCount += 1;
      }
      if (point.accuracyMeters != null) {
        best.accuracySum += point.accuracyMeters;
        best.accuracyCount += 1;
      }
      if (point.ms >= best.lastMs) {
        best.lastMs = point.ms;
        // Representative point is where the member was most recently in the cluster.
        best.lat = point.lat;
        best.lng = point.lng;
      }
      continue;
    }

    clusterCounter += 1;
    const cluster: ClusterAccumulator = {
      id: `pin:${bucket}:${clusterCounter}`,
      bucket,
      seedLat: point.lat,
      seedLng: point.lng,
      count: 1,
      firstMs: point.ms,
      lastMs: point.ms,
      lat: point.lat,
      lng: point.lng,
      batteryLevel: point.batteryLevel,
      isCharging: point.isCharging,
      speedSum: point.speedMps ?? 0,
      speedCount: point.speedMps != null ? 1 : 0,
      accuracySum: point.accuracyMeters ?? 0,
      accuracyCount: point.accuracyMeters != null ? 1 : 0,
    };
    clusters.push(cluster);
    const key = `${bucket}:${latIdx}:${lngIdx}`;
    const bucketCell = grid.get(key);
    if (bucketCell) bucketCell.push(cluster);
    else grid.set(key, [cluster]);
  }

  const sorted = clusters.sort(
    (a, b) => a.lastMs - b.lastMs || a.firstMs - b.firstMs,
  );

  // On densely sampled days, keep only clusters where the member actually
  // stayed; transient clusters along a trip would otherwise form a dotted route.
  const isDenseDay = totalPoints >= DENSE_DAY_MIN_POINTS;
  const dwellClusters = isDenseDay
    ? sorted.filter((cluster) => cluster.lastMs - cluster.firstMs >= MIN_PIN_DWELL_MS)
    : sorted;
  const chosen = dwellClusters.length > 0 ? dwellClusters : sorted;

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const pins: HistoryPin[] = [];
  const features: HistoryPinFeature[] = chosen.map((cluster, index) => {
    if (cluster.lng < minLng) minLng = cluster.lng;
    if (cluster.lng > maxLng) maxLng = cluster.lng;
    if (cluster.lat < minLat) minLat = cluster.lat;
    if (cluster.lat > maxLat) maxLat = cluster.lat;

    const firstAt = new Date(cluster.firstMs).toISOString();
    const lastAt = new Date(cluster.lastMs).toISOString();
    bucketPinCounts[cluster.bucket] += 1;

    pins.push({
      id: cluster.id,
      bucket: cluster.bucket,
      count: cluster.count,
      firstMs: cluster.firstMs,
      lastMs: cluster.lastMs,
      order: index,
      lat: cluster.lat,
      lng: cluster.lng,
      batteryLevel: cluster.batteryLevel,
      isCharging: cluster.isCharging,
      avgSpeedMps:
        cluster.speedCount > 0 ? cluster.speedSum / cluster.speedCount : null,
      avgAccuracyMeters:
        cluster.accuracyCount > 0
          ? cluster.accuracySum / cluster.accuracyCount
          : null,
    });

    return {
      type: "Feature",
      id: index,
      properties: {
        id: cluster.id,
        bucket: cluster.bucket,
        count: cluster.count,
        firstAt,
        lastAt,
        order: index,
      },
      geometry: {
        type: "Point",
        coordinates: [cluster.lng, cluster.lat],
      },
    };
  });

  const hasBounds = features.length > 0;
  const bounds: LngLatBoundsTuple | null = hasBounds
    ? [minLng, minLat, maxLng, maxLat]
    : null;
  const center: [number, number] | null = hasBounds
    ? [(minLng + maxLng) / 2, (minLat + maxLat) / 2]
    : null;

  return {
    collection: {
      type: "FeatureCollection",
      features,
    },
    pins,
    pinCount: features.length,
    totalPoints,
    bucketPointCounts,
    bucketPinCounts,
    bounds,
    center,
    fitKey: hasBounds
      ? `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}:${features.length}`
      : `empty:${totalPoints}`,
  };
}
