/**
 * Pure formatting rules that turn reverse-geocoder fields into the short
 * title and one-line address shown in the history timeline.
 */

export type ReverseGeocodeDetails = {
  name: string | null;
  street: string | null;
  area: string | null;
  city: string | null;
  region: string | null;
};

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlusCode(value: string): boolean {
  const compact = value.trim().replace(/\s+/g, "");
  return /^[23456789CFGHJMPQRVWX]{2,}\+[23456789CFGHJMPQRVWX]{2,}/i.test(compact);
}

/**
 * Rejects title parts that are not useful to a person: pure door/plot numbers
 * ("1002") and Plus Codes ("MQ96+JXG").
 */
function usefulTitlePart(value: string | null): string | null {
  const name = clean(value);
  if (!name) return null;
  if (!/[^\d\s.,#\-/]/.test(name)) return null;
  if (isPlusCode(name)) return null;
  return name;
}

/** At most two remaining parts, without repeating or containing the title. */
export function buildStopSubtitle(
  details: ReverseGeocodeDetails,
  title: string,
): string | null {
  const titleKey = title.trim().toLowerCase();
  const raw = [details.street, details.area, details.city, details.region];
  const parts: string[] = [];
  for (const value of raw) {
    const part = usefulTitlePart(value);
    if (!part) continue;
    const key = part.toLowerCase();
    if (key === titleKey) continue;
    const duplicate = parts.some((existing) => {
      const existingKey = existing.toLowerCase();
      return existingKey === key || existingKey.includes(key) || key.includes(existingKey);
    });
    if (duplicate) continue;
    parts.push(part);
  }
  if (parts.length === 0) return null;
  return parts.slice(0, 2).join(", ");
}

/** Best human title from geocoder fields, or null when nothing useful exists. */
export function unsavedStopTitle(details: ReverseGeocodeDetails): string | null {
  return (
    usefulTitlePart(details.name) ||
    usefulTitlePart(details.street) ||
    usefulTitlePart(details.area) ||
    usefulTitlePart(details.city) ||
    usefulTitlePart(details.region)
  );
}
