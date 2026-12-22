/**
 * Helpers for the per-day time range filter. Ranges use local-day minutes,
 * [0, 1440), with 1440 representing midnight at the end of the day.
 */

import type { HistoryPoint } from "../types";

export const MINUTES_PER_DAY = 24 * 60;
export const TIME_FILTER_STEP_MINUTES = 15;

export type HistoryTimeFilter = {
  startMinutes: number;
  endMinutes: number;
};

export function clampTimeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return 0;
  return Math.max(0, Math.min(MINUTES_PER_DAY, Math.round(minutes)));
}

/**
 * Clamp a range to the day and return null for invalid or full-day ranges,
 * which both mean "show the whole day".
 */
export function normalizeTimeFilter(
  filter: HistoryTimeFilter | null | undefined,
): HistoryTimeFilter | null {
  if (!filter) return null;
  const startMinutes = clampTimeMinutes(filter.startMinutes);
  const endMinutes = clampTimeMinutes(filter.endMinutes);
  if (endMinutes <= startMinutes) return null;
  if (startMinutes === 0 && endMinutes === MINUTES_PER_DAY) return null;
  return { startMinutes, endMinutes };
}

/** "9:00 AM", ..., "11:45 PM", or "Midnight" for the end of the day. */
export function formatDayMinutes(minutes: number): string {
  const clamped = clampTimeMinutes(minutes);
  if (clamped === MINUTES_PER_DAY) return "Midnight";
  const date = new Date(2000, 0, 1, 0, clamped);
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatTimeFilterLabel(filter: HistoryTimeFilter): string {
  return `${formatDayMinutes(filter.startMinutes)} – ${formatDayMinutes(
    filter.endMinutes,
  )}`;
}

/** Keep only points whose local timestamp falls inside [start, end). */
export function filterHistoryByTimeRange(
  history: HistoryPoint[],
  dayStartMs: number,
  filter: HistoryTimeFilter | null,
): HistoryPoint[] {
  const normalized = normalizeTimeFilter(filter);
  if (!normalized) return history;
  const startMs = dayStartMs + normalized.startMinutes * 60_000;
  const endMs = dayStartMs + normalized.endMinutes * 60_000;
  return history.filter((point) => {
    const ms = Date.parse(point.recordedAt);
    return Number.isFinite(ms) && ms >= startMs && ms < endMs;
  });
}

/**
 * Sensible starting range when opening the filter picker without an active
 * filter: the span of recorded points rounded out to 15-minute steps.
 */
export function suggestTimeFilter(
  history: HistoryPoint[],
  dayStartMs: number,
): HistoryTimeFilter {
  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const point of history) {
    const ms = Date.parse(point.recordedAt);
    if (Number.isFinite(ms)) {
      if (ms < minMs) minMs = ms;
      if (ms > maxMs) maxMs = ms;
    }
  }
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) {
    return { startMinutes: 9 * 60, endMinutes: 17 * 60 };
  }
  const step = TIME_FILTER_STEP_MINUTES;
  const startMinutes = Math.max(
    0,
    Math.min(
      MINUTES_PER_DAY - step,
      Math.floor((minMs - dayStartMs) / 60_000 / step) * step,
    ),
  );
  const endMinutes = Math.min(
    MINUTES_PER_DAY,
    Math.max(
      startMinutes + step,
      Math.ceil((maxMs - dayStartMs) / 60_000 / step) * step,
    ),
  );
  return { startMinutes, endMinutes };
}
