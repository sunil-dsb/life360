import type { MapRef } from "@maplibre/maplibre-react-native";

import type { PlaceSearchResult } from "./placeSearch";

type SearchBias = { lat: number; lng: number };

type RenderedFeature = Awaited<
  ReturnType<MapRef["queryRenderedFeatures"]>
>[number];

/**
 * POI layers in the OpenFreeMap Liberty style used by the Places map
 * (matches on what is already rendered in the viewport; no extra downloads).
 */
const POI_LAYERS = ["poi_r1", "poi_r7", "poi_r20", "poi_transit", "airport"];
const MIN_QUERY_LENGTH = 2;
const DEFAULT_LIMIT = 5;

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Lowercase and strip spaces/punctuation so "CP67 Mall" matches "cp67". */
function normalize(value: string): string {
  return value.toLowerCase().replace(/[\s\-_.,'"`’()/\\]+/g, "");
}

function matchScore(query: string, name: string): number {
  const q = normalize(query);
  const n = normalize(name);
  if (!q || !n) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  if (n.includes(q)) return 60;

  // Also match when the user adds extra context ("cp67, mohali").
  const firstToken = query
    .toLowerCase()
    .split(/[\s\-_.,'"`’()/\\]+/)
    .map(normalize)
    .find((token) => token.length >= 2);
  if (firstToken && n.includes(firstToken)) return 40;
  return 0;
}

function usefulName(name: string): boolean {
  if (!/[^\d\s.,#\-/]/.test(name)) return false;
  if (
    /^[23456789CFGHJMPQRVWX]{2,}\+[23456789CFGHJMPQRVWX]{2,}/i.test(
      name.replace(/\s+/g, "")
    )
  ) {
    return false;
  }
  return true;
}

function featureName(feature: RenderedFeature): string | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return (
    asText(props.name) ??
    asText(props.name_en) ??
    asText(props["name:en"]) ??
    asText(props["name:latin"]) ??
    asText(props.name_latin) ??
    null
  );
}

function featureCategory(feature: RenderedFeature): string | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const raw = asText(props.subclass) ?? asText(props.class);
  if (!raw) return null;
  return raw.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function featureCoordinates(
  feature: RenderedFeature
): { lat: number; lng: number } | null {
  const geometry = feature.geometry;
  if (!geometry || geometry.type !== "Point") return null;
  const coordinates = geometry.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const lng = Number(coordinates[0]);
  const lat = Number(coordinates[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

function distanceMeters(
  bias: SearchBias | null | undefined,
  lat: number,
  lng: number
): number {
  if (!bias || !Number.isFinite(bias.lat) || !Number.isFinite(bias.lng)) {
    return 0;
  }
  const dLat = (lat - bias.lat) * 111_320;
  const dLng = (lng - bias.lng) * 111_320 * Math.cos((bias.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/**
 * Searches named POIs already rendered on the map around the current view.
 * Reads vector-tile features the map loaded for display, so it adds no
 * network requests. Only covers the visible map area.
 */
export async function searchVisibleMapPois(
  map: MapRef | null,
  query: string,
  options: { limit?: number; bias?: SearchBias | null } = {}
): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim();
  if (!map || trimmed.length < MIN_QUERY_LENGTH) return [];

  let features: RenderedFeature[] = [];
  try {
    features = await map.queryRenderedFeatures({ layers: POI_LAYERS });
  } catch {
    features = [];
  }

  // Custom map styles may use different layer ids. Fall back to all rendered
  // features and keep ones that look like POIs (have class/subclass tags).
  if (features.length === 0) {
    try {
      const all = await map.queryRenderedFeatures();
      features = all.filter((feature) => {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        return !!(asText(props.class) || asText(props.subclass));
      });
    } catch {
      return [];
    }
  }

  const seen = new Set<string>();
  const matches: {
    result: PlaceSearchResult;
    score: number;
    distance: number;
  }[] = [];

  for (const feature of features) {
    const name = featureName(feature);
    if (!name || !usefulName(name)) continue;
    const score = matchScore(trimmed, name);
    if (score <= 0) continue;
    const point = featureCoordinates(feature);
    if (!point) continue;
    const key = `${normalize(name)}|${point.lat.toFixed(4)}|${point.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    matches.push({
      score,
      distance: distanceMeters(options.bias, point.lat, point.lng),
      result: {
        id: `map-${normalize(name)}-${point.lat.toFixed(5)}:${point.lng.toFixed(5)}`,
        name,
        addressLine: featureCategory(feature) ?? "",
        lat: point.lat,
        lng: point.lng,
      },
    });
  }

  matches.sort(
    (a, b) =>
      b.score - a.score ||
      a.distance - b.distance ||
      a.result.name.localeCompare(b.result.name)
  );

  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const results: PlaceSearchResult[] = [];
  const seenNames = new Set<string>();
  for (const match of matches) {
    if (results.length >= limit) break;
    const nameKey = normalize(match.result.name);
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    results.push(match.result);
  }
  return results;
}
