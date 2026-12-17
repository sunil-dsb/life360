/**
 * Turns raw location_history points for a day into GeoJSON pin features.
 *
 * A day of 3-second sampling can hold tens of thousands of points, many at
 * the same spot (one per minute while stationary). Each pin stands for all
 * points collected in the same ~15 m grid cell during the same time-of-day
 * bucket, so the map shows every visited place for each part of the day
 * without stacking hundreds of identical markers.
 */

import type { HistoryPoint } from "../types";
import {
  TIME_OF_DAY_ORDER,
  timeOfDayForDate,
  type TimeOfDayKey,
} from "./timeOfDay";

export interface HistoryPinProps {
  bucket: TimeOfDayKey;
  /** Raw points collapsed into this pin. */
  count: number;
  /** Earliest and latest timestamps among the collapsed points. */
  firstAt: string;
  lastAt: string;
  /** Ascending draw order (later pins painted last). */
  order: number;
}

export type HistoryPinFeature = GeoJSON.Feature<GeoJSON.Point, HistoryPinProps>;
export type HistoryPinCollection = GeoJSON.FeatureCollection<GeoJSON.Point, HistoryPinProps>;
export type LngLatBoundsTuple = [number, number, number, number];

export interface HistoryPinData {
  collection: HistoryPinCollection;
  pinCount: number;
  totalPoints: number;
  bucketPointCounts: Record<TimeOfDayKey, number>;
  /** [west, south, east, north] of the pins, or null when there are no pins. */
  bounds: LngLatBoundsTuple | null;
  center: [number, number] | null;
  /** Stable key describing the current pin set (for camera refits). */
  fitKey: string;
}

const CELL_METERS = 15;
const METERS_PER_DEG_LAT = 111_320;

function cellKey(lat: number, lng: number): string {
  const latStep = CELL_METERS / METERS_PER_DEG_LAT;
  const latIdx = Math.round(lat / latStep);
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lngStep = latStep / cosLat;
  const lngIdx = Math.round(lng / lngStep);
  return `${latIdx}:${lngIdx}`;
}

function emptyBucketCounts(): Record<TimeOfDayKey, number> {
  const counts = {} as Record<TimeOfDayKey, number>;
  for (const key of TIME_OF_DAY_ORDER) counts[key] = 0;
  return counts;
}

interface CellAccumulator {
  bucket: TimeOfDayKey;
  count: number;
  firstMs: number;
  lastMs: number;
  lat: number;
  lng: number;
}

export function buildHistoryPins(points: HistoryPoint[]): HistoryPinData {
  const bucketPointCounts = emptyBucketCounts();
  const cells = new Map<string, CellAccumulator>();
  let totalPoints = 0;

  for (const point of points) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const ms = Date.parse(point.recordedAt);
    if (!Number.isFinite(ms)) continue;

    const bucket = timeOfDayForDate(new Date(ms));
    bucketPointCounts[bucket] += 1;
    totalPoints += 1;

    const key = `${bucket}:${cellKey(point.lat, point.lng)}`;
    const existing = cells.get(key);
    if (!existing) {
      cells.set(key, {
        bucket,
        count: 1,
        firstMs: ms,
        lastMs: ms,
        lat: point.lat,
        lng: point.lng,
      });
    } else {
      existing.count += 1;
      if (ms < existing.firstMs) existing.firstMs = ms;
      if (ms > existing.lastMs) {
        existing.lastMs = ms;
        // Representative point is where the member was most recently in the cell.
        existing.lat = point.lat;
        existing.lng = point.lng;
      }
    }
  }

  const sorted = Array.from(cells.values()).sort((a, b) => a.lastMs - b.lastMs || a.firstMs - b.firstMs);

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const features: HistoryPinFeature[] = sorted.map((cell, index) => {
    if (cell.lng < minLng) minLng = cell.lng;
    if (cell.lng > maxLng) maxLng = cell.lng;
    if (cell.lat < minLat) minLat = cell.lat;
    if (cell.lat > maxLat) maxLat = cell.lat;

    return {
      type: "Feature",
      id: index,
      properties: {
        bucket: cell.bucket,
        count: cell.count,
        firstAt: new Date(cell.firstMs).toISOString(),
        lastAt: new Date(cell.lastMs).toISOString(),
        order: index,
      },
      geometry: {
        type: "Point",
        coordinates: [cell.lng, cell.lat],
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
    pinCount: features.length,
    totalPoints,
    bucketPointCounts,
    bounds,
    center,
    fitKey: hasBounds
      ? `${minLng.toFixed(6)},${minLat.toFixed(6)},${maxLng.toFixed(6)},${maxLat.toFixed(6)}:${features.length}`
      : `empty:${totalPoints}`,
  };
}
