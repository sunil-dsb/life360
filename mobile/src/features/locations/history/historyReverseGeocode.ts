import * as Location from "expo-location";

import { APP_CONFIG } from "@/lib/config";
import { geocodeKey, getCachedGeocode, setCachedGeocode } from "@/lib/db";
import type { ReverseGeocodeDetails } from "./stopLabelFormat";

export type { ReverseGeocodeDetails } from "./stopLabelFormat";

type PhotonFeature = {
  properties?: Record<string, unknown>;
};

const REQUEST_TIMEOUT_MS = 5500;
const CACHE_PREFIX = "rev:";

// Session-level memo so revisiting a day never re-queries the same stop.
const memoryCache = new Map<string, ReverseGeocodeDetails | null>();

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanPlace(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  return clean(String(value));
}

function parsePhotonFeature(feature: PhotonFeature | undefined): ReverseGeocodeDetails | null {
  const props = feature?.properties;
  if (!props) return null;

  const name = clean(props.name);
  const houseNumber = cleanPlace(props.housenumber);
  const streetName = clean(props.street);
  const street = [houseNumber, streetName].filter(Boolean).join(" ") || null;
  const area =
    clean(props.locality) ||
    clean(props.district) ||
    clean(props.suburb) ||
    clean(props.quarter) ||
    clean(props.neighbourhood);
  const city =
    clean(props.city) ||
    clean(props.town) ||
    clean(props.village) ||
    clean(props.municipality) ||
    clean(props.county);
  const region = clean(props.state);

  if (!name && !street && !area && !city && !region) return null;
  return { name, street, area, city, region };
}

async function fetchFromPhoton(
  lat: number,
  lng: number,
  signal: AbortSignal,
): Promise<ReverseGeocodeDetails | null> {
  const separator = APP_CONFIG.placeReverseUrl.includes("?") ? "&" : "?";
  const url = `${APP_CONFIG.placeReverseUrl}${separator}lat=${encodeURIComponent(
    lat.toFixed(6),
  )}&lon=${encodeURIComponent(lng.toFixed(6))}&limit=1`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { features?: PhotonFeature[] };
  const first = Array.isArray(data?.features) ? data.features[0] : undefined;
  return parsePhotonFeature(first);
}

async function fetchFromDevice(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeDetails | null> {
  try {
    const results = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const first = results?.[0];
    if (!first) return null;
    const street = [first.streetNumber, first.street].filter(Boolean).join(" ") || null;
    const details: ReverseGeocodeDetails = {
      name: clean(first.name),
      street: street || null,
      area: clean(first.district) || clean(first.subregion),
      city: clean(first.city),
      region: clean(first.region),
    };
    if (
      !details.name &&
      !details.street &&
      !details.area &&
      !details.city &&
      !details.region
    ) {
      return null;
    }
    return details;
  } catch {
    return null;
  }
}

/**
 * Resolves a coordinate to structured place/address parts.
 *
 * Uses Photon (which can return a named POI like a gym or shop), with the
 * device geocoder as an offline-friendly fallback. Results are cached in
 * SQLite using the same 7-day TTL as the map callout geocoder.
 */
export async function fetchReverseDetails(
  lat: number,
  lng: number,
): Promise<ReverseGeocodeDetails | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const key = `${CACHE_PREFIX}${geocodeKey(lat, lng)}`;

  if (memoryCache.has(key)) return memoryCache.get(key) ?? null;

  try {
    const cached = await getCachedGeocode(key);
    if (cached) {
      const parsed = JSON.parse(cached) as ReverseGeocodeDetails;
      if (parsed && typeof parsed === "object") {
        const details: ReverseGeocodeDetails = {
          name: clean(parsed.name),
          street: clean(parsed.street),
          area: clean(parsed.area),
          city: clean(parsed.city),
          region: clean(parsed.region),
        };
        memoryCache.set(key, details);
        return details;
      }
    }
  } catch {
    // Cache misses / unavailable storage should never block a lookup.
  }

  let details: ReverseGeocodeDetails | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    details = await fetchFromPhoton(lat, lng, controller.signal);
  } catch {
    details = null;
  } finally {
    clearTimeout(timer);
  }

  if (!details) {
    details = await fetchFromDevice(lat, lng);
  }

  memoryCache.set(key, details);
  if (details) {
    await setCachedGeocode(key, JSON.stringify(details)).catch(() => undefined);
  }
  return details;
}
