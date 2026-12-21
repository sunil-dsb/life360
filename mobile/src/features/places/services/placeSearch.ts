import * as Location from "expo-location";
import type { Address as NextAddress } from "expo-location/next";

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

type GeocodeHit = {
  lat: number;
  lng: number;
  label: PlaceLabel | null;
};

type NextLocationApi = {
  geocode(address: string): Promise<NextAddress[]>;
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

let nextLocationPromise: Promise<NextLocationApi | null> | null = null;

/**
 * Loads the newer `expo-location/next` API lazily so older dev builds that
 * don't include its native module still fall back to the legacy geocoder
 * instead of crashing on import.
 */
function loadNextLocation(): Promise<NextLocationApi | null> {
  if (!nextLocationPromise) {
    nextLocationPromise = import("expo-location/next")
      .then((mod) => mod.Location as unknown as NextLocationApi)
      .catch(() => null);
  }
  return nextLocationPromise;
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

/** Builds a title/address straight from a `expo-location/next` result. */
function labelFromNextAddress(
  address: NextAddress,
  fallbackName: string
): PlaceLabel | null {
  const formatted = clean(address.formattedAddress);
  const placeName = usefulPlaceName(clean(address.name));
  const city = clean(address.city);
  const country = clean(address.country);
  if (!formatted && !placeName && !city && !country) return null;

  const name = placeName || fallbackName;
  let addressLine = formatted ?? "";
  if (addressLine && placeName) {
    const lowerLine = addressLine.toLowerCase();
    const lowerName = placeName.toLowerCase();
    if (lowerLine === lowerName) {
      addressLine = "";
    } else if (lowerLine.startsWith(`${lowerName}, `)) {
      addressLine = addressLine.slice(placeName.length + 2).trim();
    }
  }
  if (!addressLine) {
    addressLine = [city, country]
      .filter((part): part is string => !!part)
      .join(", ");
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

function approximateDistanceMeters(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const dLat = (toLat - fromLat) * 111_320;
  const dLng = (toLng - fromLng) * 111_320 * Math.cos((fromLat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

async function geocodeCandidates(
  query: string,
  fallbackName: string
): Promise<GeocodeHit[]> {
  const nextLocation = await loadNextLocation();
  if (nextLocation) {
    const addresses = await nextLocation.geocode(query);
    if (!Array.isArray(addresses)) return [];
    return addresses.map((address) => ({
      lat: Number(address?.coordinates?.latitude),
      lng: Number(address?.coordinates?.longitude),
      label: address ? labelFromNextAddress(address, fallbackName) : null,
    }));
  }

  // Fallback for dev builds without the `LocationModuleNext` native module.
  const addresses = await Location.geocodeAsync(query);
  if (!Array.isArray(addresses)) return [];
  return addresses.map((address) => ({
    lat: Number(address?.latitude),
    lng: Number(address?.longitude),
    label: null,
  }));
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
    haystack.includes("no geocoding backend") ||
    haystack.includes("no_geocoder") ||
    haystack.includes("could not find the geocoder") ||
    haystack.includes("geocoder is not available") ||
    haystack.includes("geocoder is unavailable") ||
    haystack.includes("cannot find native module")
  ) {
    return new PlaceSearchError("Place search isn't available on this device.");
  }
  return new PlaceSearchError("Couldn't search places right now. Please try again.");
}

/**
 * Place/address search backed by the phone's built-in geocoder (Android
 * Geocoder / iOS CLGeocoder) through `expo-location/next`, which returns up to
 * 4 matches on Android. No API key, account, quota or third-party service is
 * involved. Queries are refined with the current map area ("<query>, <city>,
 * <region>") so local names win over far-away matches.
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

  let hits: GeocodeHit[] = [];
  try {
    hits = await geocodeCandidates(hintedQuery, trimmed);
  } catch (error) {
    throw friendlyGeocodeError(error);
  }
  if (signal?.aborted) throw abortError();

  // If the locality-refined query finds nothing (e.g. the user typed a place
  // in another city), retry the raw text.
  if ((!Array.isArray(hits) || hits.length === 0) && hintedQuery !== trimmed) {
    try {
      hits = await geocodeCandidates(trimmed, trimmed);
    } catch (error) {
      throw friendlyGeocodeError(error);
    }
    if (signal?.aborted) throw abortError();
  }

  if (!Array.isArray(hits) || hits.length === 0) return [];

  const bias = options.bias;
  const ordered =
    bias && Number.isFinite(bias.lat) && Number.isFinite(bias.lng)
      ? [...hits].sort(
          (a, b) =>
            approximateDistanceMeters(bias.lat, bias.lng, a.lat, a.lng) -
            approximateDistanceMeters(bias.lat, bias.lng, b.lat, b.lng)
        )
      : hits;

  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const seen = new Set<string>();
  const results: PlaceSearchResult[] = [];
  for (let i = 0; i < ordered.length && results.length < limit; i += 1) {
    const hit = ordered[i];
    if (!hit) continue;
    const { lat, lng } = hit;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat === 0 && lng === 0) continue;
    const dedupeKey = `${lat.toFixed(5)}|${lng.toFixed(5)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (signal?.aborted) throw abortError();

    const label = hit.label ?? (await resolveLabel(lat, lng, trimmed, signal));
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
