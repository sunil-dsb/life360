import { formatClock } from "./historyDate";

export function formatDuration(ms: number): string {
  if (ms < 60_000) return "under 1 min";
  const totalMinutes = Math.round(ms / 60_000);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return "0 m";
  if (meters < 1000) {
    const rounded = meters < 100 ? Math.round(meters / 5) * 5 : Math.round(meters / 10) * 10;
    return `${Math.max(5, rounded)} m`;
  }
  const km = meters / 1000;
  const rounded = km >= 10 ? Math.round(km) : Math.round(km * 10) / 10;
  return `${rounded} km`;
}

/** Speed in km/h, or "Still" for near-zero dwell samples. Null if unknown. */
export function formatSpeedKmh(mps: number | null | undefined): string | null {
  if (mps == null || !Number.isFinite(mps) || mps < 0) return null;
  if (mps < 0.5) return "Still";
  const kmh = mps * 3.6;
  const rounded = kmh < 10 ? Math.round(kmh * 10) / 10 : Math.round(kmh);
  return `${rounded} km/h`;
}

/** GPS accuracy radius, e.g. "±8 m". Null if unknown. */
export function formatAccuracyMeters(
  meters: number | null | undefined,
): string | null {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return null;
  if (meters < 1) return "<1 m";
  return `±${Math.round(meters)} m`;
}

export function formatTimeRange(startMs: number, endMs: number): string {
  return `${formatClock(startMs)} – ${formatClock(endMs)}`;
}

export function formatTimeWithDuration(startMs: number, endMs: number): string {
  return `${formatTimeRange(startMs, endMs)} · ${formatDuration(endMs - startMs)}`;
}

/**
 * One plain-language sentence describing the day. Names are resolved
 * separately, so this stays stable while addresses are still loading.
 */
export function buildDaySummary(input: {
  stopCount: number;
  tripCount: number;
  totalDistanceMeters: number;
  hasData: boolean;
}): string {
  const { stopCount, tripCount, totalDistanceMeters, hasData } = input;
  if (!hasData) return "";
  if (stopCount === 0) {
    return tripCount > 0
      ? "Movement was recorded, but there were no stops long enough to list."
      : "Only a brief location signal was recorded.";
  }
  const places = `${stopCount} ${stopCount === 1 ? "place" : "places"}`;
  const travelled = totalDistanceMeters >= 40;
  if (!travelled) {
    return stopCount === 1
      ? "Stayed around one place."
      : `Visited ${places} close together.`;
  }
  const about = `about ${formatDistance(totalDistanceMeters)}`;
  return stopCount === 1
    ? `Stayed around one place and travelled ${about}.`
    : `Visited ${places} and travelled ${about}.`;
}
