/**
 * Local-calendar helpers for the member history day model.
 *
 * The app retains location_history for 30 days (supabase/migrations/0002), so
 * dayOffset 0 is today and dayOffset 29 is the oldest selectable day.
 */

export const HISTORY_RETENTION_DAYS = 30;
export const MAX_HISTORY_DAY_OFFSET = HISTORY_RETENTION_DAYS - 1;

export function startOfLocalDay(date: Date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function clampDayOffset(dayOffset: number): number {
  if (!Number.isFinite(dayOffset)) return 0;
  return Math.max(0, Math.min(MAX_HISTORY_DAY_OFFSET, Math.round(dayOffset)));
}

/** Local midnight for a day offset (0 = today, 1 = yesterday). */
export function getDayDate(dayOffset: number, now: Date = new Date()): Date {
  const today = startOfLocalDay(now);
  return addLocalDays(today, -clampDayOffset(dayOffset));
}

/** Whole local day [start, end) for fetching history. */
export function getLocalDayRange(
  dayOffset = 0,
  now: Date = new Date(),
): { start: Date; end: Date } {
  const start = getDayDate(dayOffset, now);
  const end = addLocalDays(start, 1);
  return { start, end };
}

/** Calendar-day difference between a date and today, or null when out of range. */
export function getDayOffsetFromDate(
  date: Date,
  now: Date = new Date(),
): number | null {
  const target = startOfLocalDay(date).getTime();
  const today = startOfLocalDay(now).getTime();
  const diffDays = Math.round((today - target) / 86_400_000);
  if (diffDays < 0 || diffDays > MAX_HISTORY_DAY_OFFSET) return null;
  return diffDays;
}

/** Monday-based week start for a date. */
export function getWeekStart(date: Date): Date {
  const day = startOfLocalDay(date);
  const mondayOffset = (day.getDay() + 6) % 7;
  return addLocalDays(day, -mondayOffset);
}

export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatClockIso(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? formatClock(ms) : "";
}

/** "Today, 21 December" / "Yesterday, 20 December" / "Monday, 15 December". */
export function formatDayHeading(dayOffset: number, now: Date = new Date()): string {
  const offset = clampDayOffset(dayOffset);
  const date = getDayDate(offset, now);
  const calendar = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
  });
  if (offset === 0) return `Today, ${calendar}`;
  if (offset === 1) return `Yesterday, ${calendar}`;
  const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
  return `${weekday}, ${calendar}`;
}

/** Compact date for empty-state copy, e.g. "21 December". */
export function formatDayDate(dayOffset: number, now: Date = new Date()): string {
  return getDayDate(clampDayOffset(dayOffset), now).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
  });
}

export function formatMonthHeading(monthStart: Date): string {
  return monthStart.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
}

/** Two-letter weekday label, e.g. "Mo", "Tu". */
export function shortWeekday(date: Date): string {
  const label = date.toLocaleDateString(undefined, { weekday: "short" });
  return label.slice(0, 2);
}

export function fullDateLabel(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export type WeekDayCell = {
  date: Date;
  dayOffset: number | null;
  dayNumber: number;
  weekday: string;
  isToday: boolean;
  isSelected: boolean;
  disabled: boolean;
};

/** Seven cells for the Monday-based week containing `selectedDate`. */
export function getWeekDays(
  selectedDate: Date,
  now: Date = new Date(),
): WeekDayCell[] {
  const todayOffset = 0;
  const selectedStart = startOfLocalDay(selectedDate).getTime();
  const weekStart = getWeekStart(selectedDate);
  const cells: WeekDayCell[] = [];
  for (let i = 0; i < 7; i += 1) {
    const date = addLocalDays(weekStart, i);
    const dayOffset = getDayOffsetFromDate(date, now);
    cells.push({
      date,
      dayOffset,
      dayNumber: date.getDate(),
      weekday: shortWeekday(date),
      isToday: dayOffset === todayOffset,
      isSelected: date.getTime() === selectedStart,
      disabled: dayOffset == null,
    });
  }
  return cells;
}

export function canGoToOlderWeek(
  selectedDate: Date,
  now: Date = new Date(),
): boolean {
  const weekStart = getWeekStart(selectedDate);
  const earliest = getDayDate(MAX_HISTORY_DAY_OFFSET, now);
  return weekStart.getTime() > getWeekStart(earliest).getTime();
}

export function canGoToNewerWeek(
  selectedDate: Date,
  now: Date = new Date(),
): boolean {
  const weekStart = getWeekStart(selectedDate);
  return weekStart.getTime() < getWeekStart(now).getTime();
}

/** Offset for moving the selection one week older (-1) or newer (+1). */
export function shiftDayOffsetByWeek(
  dayOffset: number,
  direction: "older" | "newer",
): number {
  const delta = direction === "older" ? 7 : -7;
  return clampDayOffset(dayOffset + delta);
}

export type MonthCell = {
  key: string;
  date: Date | null;
  dayOffset: number | null;
  dayNumber: number | null;
  isToday: boolean;
  isSelected: boolean;
};

/** Monday-first month grid with leading/trailing blanks. */
export function getMonthGrid(
  monthStart: Date,
  selectedDayOffset: number,
  now: Date = new Date(),
): MonthCell[] {
  const year = monthStart.getFullYear();
  const month = monthStart.getMonth();
  const first = new Date(year, month, 1);
  const leading = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: MonthCell[] = [];
  for (let i = 0; i < leading; i += 1) {
    cells.push({
      key: `blank-${i}`,
      date: null,
      dayOffset: null,
      dayNumber: null,
      isToday: false,
      isSelected: false,
    });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const offset = getDayOffsetFromDate(date, now);
    cells.push({
      key: `day-${day}`,
      date,
      dayOffset: offset,
      dayNumber: day,
      isToday: offset === 0,
      isSelected: offset != null && offset === selectedDayOffset,
    });
  }
  return cells;
}
