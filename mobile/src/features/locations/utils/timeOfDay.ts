/**
 * Time-of-day buckets for the location-history pins and local-day helpers.
 *
 * Buckets use the device's local wall-clock hour of each recorded point:
 *   night      9 PM – 6 AM
 *   morning    6 AM – 12 PM
 *   afternoon  12 PM – 5 PM
 *   evening    5 PM – 9 PM
 */

export type TimeOfDayKey = "morning" | "afternoon" | "evening" | "night";

export interface TimeOfDayDef {
  key: TimeOfDayKey;
  label: string;
  rangeLabel: string;
  color: string;
}

export const TIME_OF_DAY: Record<TimeOfDayKey, TimeOfDayDef> = {
  morning: {
    key: "morning",
    label: "Morning",
    rangeLabel: "6 AM – 12 PM",
    color: "#F2B01E",
  },
  afternoon: {
    key: "afternoon",
    label: "Afternoon",
    rangeLabel: "12 PM – 5 PM",
    color: "#C23B2E",
  },
  evening: {
    key: "evening",
    label: "Evening",
    rangeLabel: "5 PM – 9 PM",
    color: "#20308A",
  },
  night: {
    key: "night",
    label: "Night",
    rangeLabel: "9 PM – 6 AM",
    color: "#3C3F44",
  },
};

export const TIME_OF_DAY_ORDER: TimeOfDayKey[] = [
  "morning",
  "afternoon",
  "evening",
  "night",
];

export function timeOfDayForDate(date: Date): TimeOfDayKey {
  const hour = date.getHours();
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

export function timeOfDayForIso(iso: string): TimeOfDayKey {
  return timeOfDayForDate(new Date(iso));
}

/**
 * Local-midnight-to-local-midnight range for a day.
 * `dayOffset` = 0 is today, 1 is yesterday, etc. `end` is exclusive.
 */
export function getLocalDayRange(
  dayOffset = 0,
  now: Date = new Date(),
): { start: Date; end: Date } {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - dayOffset,
    0,
    0,
    0,
    0,
  );
  const end = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - dayOffset + 1,
    0,
    0,
    0,
    0,
  );
  return { start, end };
}

/** "Today" / "Yesterday" / "Mon, Dec 15" for a day offset from today. */
export function dayOffsetLabel(dayOffset: number, now: Date = new Date()): string {
  if (dayOffset === 0) return "Today";
  if (dayOffset === 1) return "Yesterday";
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset);
  return day.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Always an explicit calendar date, e.g. "Wed, Dec 17". */
export function dayOffsetDateLabel(dayOffset: number, now: Date = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset);
  return day.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
