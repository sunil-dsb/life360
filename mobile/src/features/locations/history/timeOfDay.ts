/**
 * Time-of-day periods for the location-history pins.
 *
 * Buckets use the device's local wall-clock hour of each recorded point:
 *   night      9 PM – 6 AM
 *   morning    6 AM – 12 PM
 *   afternoon  12 PM – 5 PM
 *   evening    5 PM – 9 PM
 *
 * Colors are shared by the generated pin sprites (scripts/generate-history-pins.mjs),
 * the legend and the timeline markers. Keep both files in sync when tuning them.
 */

export type TimeOfDayKey = "morning" | "afternoon" | "evening" | "night";

export interface TimeOfDayDef {
  key: TimeOfDayKey;
  label: string;
  rangeLabel: string;
  /** Dark accent for text and glyphs on a white badge. */
  ink: string;
  /** Bright top of the pin body gradient. */
  colorLight: string;
  /** Mid/primary pin color. */
  color: string;
  /** Deep bottom of the pin body gradient. */
  colorDeep: string;
  /** Very light tint used behind timeline markers/cards. */
  wash: string;
}

export const TIME_OF_DAY: Record<TimeOfDayKey, TimeOfDayDef> = {
  morning: {
    key: "morning",
    label: "Morning",
    rangeLabel: "6 AM – 12 PM",
    ink: "#8F5504",
    colorLight: "#F8C65B",
    color: "#E29A1C",
    colorDeep: "#B97006",
    wash: "#FDF2DC",
  },
  afternoon: {
    key: "afternoon",
    label: "Afternoon",
    rangeLabel: "12 PM – 5 PM",
    ink: "#A93424",
    colorLight: "#F6836B",
    color: "#DD523C",
    colorDeep: "#B73724",
    wash: "#FCEAE5",
  },
  evening: {
    key: "evening",
    label: "Evening",
    rangeLabel: "5 PM – 9 PM",
    ink: "#332B9E",
    colorLight: "#7C72EE",
    color: "#5146D2",
    colorDeep: "#342BA6",
    wash: "#ECEAFB",
  },
  night: {
    key: "night",
    label: "Night",
    rangeLabel: "9 PM – 6 AM",
    ink: "#1F2433",
    colorLight: "#5C647C",
    color: "#3A4155",
    colorDeep: "#1D2231",
    wash: "#E9ECF3",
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

export function timeOfDayForMs(ms: number): TimeOfDayKey {
  return timeOfDayForDate(new Date(ms));
}

export function timeOfDayForIso(iso: string): TimeOfDayKey {
  return timeOfDayForDate(new Date(iso));
}
