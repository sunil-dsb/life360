import { useEffect, useMemo, useState } from "react";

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

type SearchStatus = "idle" | "loading" | "success" | "error";

type SearchBias = { lat: number; lng: number };

type CacheEntry = {
  at: number;
  results: PlaceSearchResult[];
};

const searchCache = new Map<string, CacheEntry>();

function cacheKey(query: string, bias: SearchBias | null): string {
  const biasPart = bias ? `${bias.lat.toFixed(2)}:${bias.lng.toFixed(2)}` : "none";
  return `${query.trim().toLowerCase()}|${biasPart}`;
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

type UsePlaceSearchOptions = {
  query: string;
  enabled?: boolean;
  /** Current map focus, used only as a locality hint for the query. */
  biasLat?: number | null;
  biasLng?: number | null;
};

/**
 * Debounced, cancellable place search backed by the device geocoder, with a
 * short in-memory cache. Requires at least 2 characters; stale requests are
 * discarded on unmount or whenever the query or map area changes.
 */
export function usePlaceSearch({
  query,
  enabled = true,
  biasLat = null,
  biasLng = null,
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

    const key = cacheKey(trimmed, bias);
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
          const nextResults = await searchPlaces(trimmed, {
            bias,
            limit: 5,
            signal: controller.signal,
          });
          if (cancelled) return;
          writeCache(key, nextResults);
          setResults(nextResults);
          setError(null);
          setStatus("success");
        } catch (err) {
          if (cancelled) return;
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
  }, [enabled, query, bias]);

  return {
    results,
    loading: status === "loading",
    error,
    hasSearched: status === "success" || status === "error",
  };
}
