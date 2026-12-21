import * as Location from "expo-location";

import { geocodeKey, getCachedGeocode, setCachedGeocode } from "@/lib/db";

export type PlaceSearchResult = {
  id: string;
  name: string;
  addressLine: string;
  lat: number;
  lng: number;
};

type SearchBias = { lat: number; lng: number };

type SearchPlacesOptions = {
  limit?: number;
  signal?: AbortSignal;
  /** Current map focus; used as a locality hint so common names like
   *  "Sector 69" resolve near the user instead of another city. */
  bias?: SearchBias | null;
};

type PlaceLabel = {
  name: string;
  addressLine: string;
};

const MIN_QUERY_LENGTH = 2;
const DEFAULT_LIMIT = 5;

/** User-facing search failure; other errors are treated as unexpected by the hook. */
export class PlaceSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaceSearchError";
  }
}

function abortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Rejects bare door/plot numbers ("638") and Plus Codes as a result title. */
function usefulPlaceName(value: string | null): string | null {
  if (!value) return null;
  if (!/[^\d\s.,#\-/]/.test(value)) return null;
  if (/^[23456789CFGHJMPQRVWX]{2,}\+[23456789CFGHJMPQRVWX]{2,}/i.test(value.replace(/\s+/g, ""))) {
    return null;
  }
  return value;
}

function labelFromAddress(
  address: Location.LocationGeocodedAddress,
  fallbackName: string
): PlaceLabel {
  const placeName = usefulPlaceName(clean(address.name));
  const street = clean(
    [clean(address.streetNumber), clean(address.street)].filter(Boolean).join(" ")
  );
  const locality = clean(address.district) || clean(address.subregion);
  const city = clean(address.city);
  const region = clean(address.region);
  const postalCode = clean(address.postalCode);
  const country = clean(address.country);
  const formatted = clean(address.formattedAddress);

  const name = placeName || street || locality || city || fallbackName;
  const seen = new Set<string>([name.toLowerCase()]);
  const parts: string[] = [];
  const addPart = (value: string | null) => {
    if (!value) return;
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(value);
  };
  addPart(street);
  addPart(locality);
  addPart(city);
  addPart(region);
  addPart(postalCode);
  addPart(country);

  let addressLine = parts.slice(0, 4).join(", ");
  if (!addressLine && formatted && formatted.toLowerCase() !== name.toLowerCase()) {
    addressLine = formatted;
  }
  return { name, addressLine };
}

async function resolveLabel(
  lat: number,
  lng: number,
  fallbackName: string,
  signal?: AbortSignal
): Promise<PlaceLabel> {
  const cacheKey = `search-label:${geocodeKey(lat, lng)}`;
  try {
    const cached = await getCachedGeocode(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as Partial<PlaceLabel>;
      const name = clean(parsed?.name) ?? fallbackName;
      const addressLine = clean(parsed?.addressLine) ?? "";
      return { name, addressLine };
    }
  } catch {
    // A cache miss or storage hiccup should never block search results.
  }

  if (signal?.aborted) throw abortError();

  let label: PlaceLabel = { name: fallbackName, addressLine: "" };
  try {
    const reversed = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const first = reversed?.[0];
    if (first) label = labelFromAddress(first, fallbackName);
  } catch {
    // Reverse geocoding is best-effort; the typed text still works as a title.
  }

  try {
    await setCachedGeocode(cacheKey, JSON.stringify(label));
  } catch {
    // Ignore cache write failures.
  }
  return label;
}

/**
 * Resolves the map's current area to "<city>, <region>" so plain queries like
 * "Sector 69" can be searched near where the user is looking.
 */
async function getLocalityHint(
  bias: SearchBias | null | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  if (
    !bias ||
    !Number.isFinite(bias.lat) ||
    !Number.isFinite(bias.lng) ||
    (bias.lat === 0 && bias.lng === 0)
  ) {
    return null;
  }
  const cacheKey = `search-hint:${geocodeKey(bias.lat, bias.lng)}`;
  try {
    const cached = await getCachedGeocode(cacheKey);
    if (cached !== null) {
      const parsed = JSON.parse(cached) as { hint?: unknown };
      return typeof parsed?.hint === "string" && parsed.hint ? parsed.hint : null;
    }
  } catch {
    // Ignore cache issues and look it up again.
  }
  if (signal?.aborted) throw abortError();

  let hint: string | null = null;
  try {
    const reversed = await Location.reverseGeocodeAsync({
      latitude: bias.lat,
      longitude: bias.lng,
    });
    const first = reversed?.[0];
    if (first) {
      const city =
        clean(first.city) ||
        clean(first.district) ||
        clean(first.subregion) ||
        clean(first.region);
      const region = clean(first.region);
      const parts: string[] = [];
      for (const part of [city, region]) {
        if (!part) continue;
        if (parts.some((p) => p.toLowerCase() === part.toLowerCase())) continue;
        parts.push(part);
      }
      hint = parts.length > 0 ? parts.join(", ") : null;
    }
  } catch {
    hint = null;
  }

  try {
    await setCachedGeocode(cacheKey, JSON.stringify({ hint }));
  } catch {
    // Ignore cache write failures.
  }
  return hint;
}

function buildQueryWithHint(query: string, hint: string | null): string {
  if (!hint) return query;
  const lower = query.toLowerCase();
  const missing = hint
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !lower.includes(part.toLowerCase()));
  if (missing.length === 0) return query;
  return `${query}, ${missing.join(", ")}`;
}

function friendlyGeocodeError(error: unknown): PlaceSearchError {
  if (error instanceof PlaceSearchError) return error;
  const name = error instanceof Error ? error.name : "";
  const code =
    typeof (error as { code?: unknown } | null)?.code === "string"
      ? String((error as { code?: string }).code)
      : "";
  const message = error instanceof Error ? error.message : "";
  const haystack = `${name} ${code} ${message}`.toLowerCase();
  if (haystack.includes("unauthor") || haystack.includes("permission")) {
    return new PlaceSearchError("Allow location access to search for places.");
  }
  if (
    haystack.includes("geocoder") ||
    haystack.includes("geocode") ||
    haystack.includes("no_geocoder")
  ) {
    return new PlaceSearchError("Place search isn't available on this device.");
  }
  return new PlaceSearchError("Couldn't search places right now. Please try again.");
}

/**
 * Place/address search backed by the phone's built-in geocoder (Android
 * Geocoder / iOS CLGeocoder). No API key, account, quota or third-party
 * service is involved. Android returns a single best match; iOS may return a
 * few. Queries are refined with the current map area ("<query>, <city>,
 * <region>") so local names win over far-away matches, and each match is
 * reverse-geocoded for a readable title/address and cached in SQLite.
 */
export async function searchPlaces(
  query: string,
  options: SearchPlacesOptions = {}
): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < MIN_QUERY_LENGTH) return [];
  const signal = options.signal;
  if (signal?.aborted) throw abortError();

  const permission = await Location.getForegroundPermissionsAsync();
  if (permission.status !== "granted") {
    const requested = await Location.requestForegroundPermissionsAsync();
    if (requested.status !== "granted") {
      throw new PlaceSearchError("Allow location access to search for places.");
    }
  }
  if (signal?.aborted) throw abortError();

  const hint = await getLocalityHint(options.bias, signal);
  const hintedQuery = buildQueryWithHint(trimmed, hint);
  if (signal?.aborted) throw abortError();

  let hits: Location.LocationGeocodedLocation[] = [];
  try {
    hits = await Location.geocodeAsync(hintedQuery);
  } catch (error) {
    throw friendlyGeocodeError(error);
  }
  if (signal?.aborted) throw abortError();

  // If the locality-refined query finds nothing (e.g. the user typed a place
  // in another city), retry the raw text.
  if ((!Array.isArray(hits) || hits.length === 0) && hintedQuery !== trimmed) {
    try {
      hits = await Location.geocodeAsync(trimmed);
    } catch (error) {
      throw friendlyGeocodeError(error);
    }
    if (signal?.aborted) throw abortError();
  }

  if (!Array.isArray(hits) || hits.length === 0) return [];

  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const seen = new Set<string>();
  const results: PlaceSearchResult[] = [];
  for (let i = 0; i < hits.length && results.length < limit; i += 1) {
    const hit = hits[i];
    if (!hit) continue;
    const lat = Number(hit.latitude);
    const lng = Number(hit.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat === 0 && lng === 0) continue;
    const dedupeKey = `${lat.toFixed(5)}|${lng.toFixed(5)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (signal?.aborted) throw abortError();

    const label = await resolveLabel(lat, lng, trimmed, signal);
    if (signal?.aborted) throw abortError();
    results.push({
      id: `device-${lat.toFixed(5)}:${lng.toFixed(5)}`,
      name: label.name,
      addressLine: label.addressLine,
      lat,
      lng,
    });
  }
  return results;
}
