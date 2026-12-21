import { useEffect, useMemo, useState, type RefObject } from "react";
import type { MapRef } from "@maplibre/maplibre-react-native";

import { searchVisibleMapPois } from "../services/mapPoiSearch";
import {
  PlaceSearchError,
  searchPlaces,
  type PlaceSearchResult,
} from "../services/placeSearch";

const MIN_QUERY_LENGTH = 2;
/** Longer debounce than a web API: the OS geocoder is resource heavy and
 *  should not be queried on every keystroke. */
const DEBOUNCE_MS = 700;
const TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX_ENTRIES = 24;
const RESULT_LIMIT = 5;

type SearchStatus = "idle" | "loading" | "success" | "error";

type SearchBias = { lat: number; lng: number };

type CacheEntry = {
  at: number;
  results: PlaceSearchResult[];
};

const searchCache = new Map<string, CacheEntry>();

function cacheKey(query: string, bias: SearchBias | null, mapReady: boolean): string {
  const biasPart = bias ? `${bias.lat.toFixed(2)}:${bias.lng.toFixed(2)}` : "none";
  return `${query.trim().toLowerCase()}|${biasPart}|${mapReady ? "map" : "nomap"}`;
}

function readCache(key: string): PlaceSearchResult[] | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > CACHE_TTL_MS) {
    searchCache.delete(key);
    return null;
  }
  return entry.results;
}

function writeCache(key: string, results: PlaceSearchResult[]) {
  if (searchCache.has(key)) searchCache.delete(key);
  searchCache.set(key, { at: Date.now(), results });
  while (searchCache.size > CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next().value;
    if (oldest === undefined) break;
    searchCache.delete(oldest);
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || /abort/i.test(error.message))
  );
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function distanceMeters(a: PlaceSearchResult, b: PlaceSearchResult): number {
  const dLat = (a.lat - b.lat) * 111_320;
  const dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/** Merges visible-map POI matches (ranked first) with geocoder address hits. */
function mergeResults(
  mapResults: PlaceSearchResult[],
  geocoderResults: PlaceSearchResult[],
  limit: number
): PlaceSearchResult[] {
  const merged: PlaceSearchResult[] = [];
  const seenCoords = new Set<string>();
  const add = (result: PlaceSearchResult) => {
    if (merged.length >= limit) return;
    const coordKey = `${result.lat.toFixed(5)}:${result.lng.toFixed(5)}`;
    if (seenCoords.has(coordKey)) return;
    const nameKey = normalizeName(result.name);
    if (
      nameKey &&
      merged.some(
        (existing) =>
          normalizeName(existing.name) === nameKey &&
          distanceMeters(existing, result) < 150
      )
    ) {
      return;
    }
    seenCoords.add(coordKey);
    merged.push(result);
  };
  for (const result of mapResults) add(result);
  for (const result of geocoderResults) add(result);
  return merged;
}

type UsePlaceSearchOptions = {
  query: string;
  enabled?: boolean;
  /** Current map focus, used as a locality hint for the query and for POI distance ranking. */
  biasLat?: number | null;
  biasLng?: number | null;
  /** Map reference used to match named POIs already rendered in the view. */
  mapRef?: RefObject<MapRef | null> | null;
  /** Whether the map style has finished loading; map POIs need it. */
  mapReady?: boolean;
};

/**
 * Debounced, cancellable place search backed by the device geocoder (up to 4
 * address matches) plus named POIs already rendered on the map, with a short
 * in-memory cache. Requires at least 2 characters; stale requests are
 * discarded on unmount or whenever the query, map area or map readiness changes.
 */
export function usePlaceSearch({
  query,
  enabled = true,
  biasLat = null,
  biasLng = null,
  mapRef = null,
  mapReady = true,
}: UsePlaceSearchOptions) {
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [status, setStatus] = useState<SearchStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const bias = useMemo<SearchBias | null>(() => {
    if (
      biasLat == null ||
      biasLng == null ||
      !Number.isFinite(biasLat) ||
      !Number.isFinite(biasLng)
    ) {
      return null;
    }
    return {
      lat: Math.round(biasLat * 100) / 100,
      lng: Math.round(biasLng * 100) / 100,
    };
  }, [biasLat, biasLng]);

  useEffect(() => {
    if (!enabled) {
      const resetTimer = setTimeout(() => {
        setResults([]);
        setError(null);
        setStatus("idle");
      }, 0);
      return () => clearTimeout(resetTimer);
    }

    const trimmed = query.trim();

    if (trimmed.length < MIN_QUERY_LENGTH) {
      const resetTimer = setTimeout(() => {
        setResults([]);
        setError(null);
        setStatus("idle");
      }, 0);
      return () => clearTimeout(resetTimer);
    }

    const key = cacheKey(trimmed, bias, mapReady);
    const cached = readCache(key);
    if (cached) {
      const cacheTimer = setTimeout(() => {
        setResults(cached);
        setError(null);
        setStatus("success");
      }, 0);
      return () => clearTimeout(cacheTimer);
    }

    let cancelled = false;
    const controller = new AbortController();
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const startTimer = setTimeout(() => {
      if (cancelled) return;
      setResults([]);
      setError(null);
      setStatus("loading");
    }, 0);

    const debounceTimer = setTimeout(() => {
      if (cancelled) return;
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TIMEOUT_MS);

      void (async () => {
        try {
          const [geoOutcome, poiResults] = await Promise.all([
            searchPlaces(trimmed, {
              bias,
              limit: RESULT_LIMIT,
              signal: controller.signal,
            }).then(
              (value) => ({ ok: true as const, value }),
              (error: unknown) => ({ ok: false as const, error })
            ),
            mapReady
              ? searchVisibleMapPois(mapRef?.current ?? null, trimmed, {
                  bias,
                  limit: RESULT_LIMIT,
                })
              : Promise.resolve<PlaceSearchResult[]>([]),
          ]);
          if (cancelled) return;

          const merged = mergeResults(
            poiResults,
            geoOutcome.ok ? geoOutcome.value : [],
            RESULT_LIMIT
          );

          if (merged.length > 0 || geoOutcome.ok) {
            writeCache(key, merged);
            setResults(merged);
            setError(null);
            setStatus("success");
            return;
          }

          const err = geoOutcome.error;
          if (isAbortError(err) && !timedOut) return;
          setResults([]);
          setError(
            timedOut
              ? "Search took too long. Please try again."
              : err instanceof PlaceSearchError
                ? err.message
                : "Couldn't search right now. Please try again."
          );
          setStatus("error");
        } finally {
          if (timeoutTimer) clearTimeout(timeoutTimer);
        }
      })();
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      clearTimeout(debounceTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      controller.abort();
    };
  }, [enabled, query, bias, mapReady, mapRef]);

  return {
    results,
    loading: status === "loading",
    error,
    hasSearched: status === "success" || status === "error",
  };
}
