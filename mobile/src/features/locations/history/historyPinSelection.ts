import { haversineMeters } from "../utils/geo";
import type { DayStory, HistoryStopItem } from "./dayStory";
import type { HistoryPin, HistoryPinData } from "./historyPins";
import { timeOfDayForMs } from "./timeOfDay";

/**
 * Links timeline stops and map pins so selecting either entry point highlights
 * the same place. Pins cluster by time-of-day bucket inside ~50 m, while stops
 * describe a longer stay, so a stop can touch several pins; we prefer the pin
 * whose bucket matches the stop's starting period (matching the stop row's
 * artwork), then the largest time overlap and closest coordinate.
 */

const MATCH_MAX_DISTANCE_M = 250;
const MATCH_TIME_SLACK_MS = 60_000;

function timeOverlapMs(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number | null {
  const lo = Math.max(aStart, bStart - MATCH_TIME_SLACK_MS);
  const hi = Math.min(aEnd, bEnd + MATCH_TIME_SLACK_MS);
  if (hi < lo) return null;
  return Math.max(0, hi - lo);
}

export function findPinForStop(
  pinData: HistoryPinData | null | undefined,
  stop: HistoryStopItem | null | undefined,
): HistoryPin | null {
  if (!pinData || !stop) return null;

  const stopBucket = timeOfDayForMs(stop.startedMs);
  const candidates: {
    pin: HistoryPin;
    sameBucket: boolean;
    overlapMs: number;
    distance: number;
  }[] = [];

  for (const pin of pinData.pins) {
    const distance = haversineMeters(pin.lat, pin.lng, stop.lat, stop.lng);
    if (distance > MATCH_MAX_DISTANCE_M) continue;
    const overlapMs = timeOverlapMs(
      pin.firstMs,
      pin.lastMs,
      stop.startedMs,
      stop.endedMs,
    );
    if (overlapMs == null) continue;
    candidates.push({
      pin,
      sameBucket: pin.bucket === stopBucket,
      overlapMs,
      distance,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      Number(b.sameBucket) - Number(a.sameBucket) ||
      b.overlapMs - a.overlapMs ||
      a.distance - b.distance ||
      a.pin.firstMs - b.pin.firstMs,
  );
  return candidates[0].pin;
}

export function findStopForPin(
  story: DayStory | null | undefined,
  pin: HistoryPin | null | undefined,
): HistoryStopItem | null {
  if (!story || !pin) return null;

  const candidates: {
    stop: HistoryStopItem;
    overlapMs: number;
    distance: number;
  }[] = [];

  for (const stop of story.stops) {
    const distance = haversineMeters(pin.lat, pin.lng, stop.lat, stop.lng);
    if (distance > MATCH_MAX_DISTANCE_M) continue;
    const overlapMs = timeOverlapMs(
      pin.firstMs,
      pin.lastMs,
      stop.startedMs,
      stop.endedMs,
    );
    if (overlapMs == null) continue;
    candidates.push({ stop, overlapMs, distance });
  }

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      b.overlapMs - a.overlapMs ||
      a.distance - b.distance ||
      a.stop.startedMs - b.stop.startedMs,
  );
  return candidates[0].stop;
}
