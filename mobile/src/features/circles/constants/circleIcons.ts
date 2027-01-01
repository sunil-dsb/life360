export const CIRCLE_ICON_PRESETS = [
  { key: "people", label: "Group" },
  { key: "home", label: "Home" },
  { key: "heart", label: "Loved Ones" },
  { key: "briefcase", label: "Work" },
  { key: "school", label: "School" },
  { key: "car", label: "Commute" },
  { key: "airplane", label: "Travel" },
  { key: "shield-checkmark", label: "Safety" },
  { key: "fitness", label: "Fitness" },
  { key: "star", label: "Favorites" },
] as const;

export type CircleIcon = (typeof CIRCLE_ICON_PRESETS)[number]["key"];

export const DEFAULT_CIRCLE_ICON: CircleIcon = "people";

const CIRCLE_ICON_SET = new Set<string>(CIRCLE_ICON_PRESETS.map((p) => p.key));

/** Returns true when `value` matches one of the fixed preset keys. */
export function isCircleIcon(value: string): value is CircleIcon {
  return CIRCLE_ICON_SET.has(value);
}

/** Normalizes DB/untrusted icon values safely to a valid preset key. */
export function normalizeCircleIcon(value: string | null | undefined): CircleIcon {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (isCircleIcon(normalized)) return normalized;
  }
  return DEFAULT_CIRCLE_ICON;
}
