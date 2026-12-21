import { useEffect, useMemo, useState } from "react";

import { haversineMeters, iconForKind, placeKindFromName } from "../utils/geo";
import type { HistoryStopItem, SavedPlaceLite } from "./dayStory";
import { fetchReverseDetails } from "./historyReverseGeocode";
import {
  buildStopSubtitle,
  unsavedStopTitle,
  type ReverseGeocodeDetails,
} from "./stopLabelFormat";

export type StopLabel = {
  /** Null while a non-saved stop is still being resolved. */
  title: string | null;
  subtitle: string | null;
  /** Ionicons glyph name. */
  icon: string;
  loading: boolean;
};

const NEARBY_PLACE_METERS = 2500;
const LOOKUP_CONCURRENCY = 3;

function stopKey(stop: HistoryStopItem): string {
  return `${stop.id}:${stop.startedMs}`;
}

function nearestSavedPlace(
  stop: HistoryStopItem,
  places: SavedPlaceLite[],
): SavedPlaceLite | null {
  let best: SavedPlaceLite | null = null;
  let bestDistance = Infinity;
  for (const place of places) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
    const distance = haversineMeters(stop.lat, stop.lng, place.lat, place.lng);
    if (distance < bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best && bestDistance <= NEARBY_PLACE_METERS ? best : null;
}

/**
 * Resolves human labels for each stop asynchronously.
 *
 * Saved Places paint immediately; other stops fill in as reverse geocoding
 * completes, without blocking the map or timeline. Never throws: a failed
 * lookup falls back to "Near <saved place>" or "Unnamed place".
 */
export function useStopLabels(
  stops: HistoryStopItem[],
  places: SavedPlaceLite[],
): Record<string, StopLabel> {
  const [detailsByKey, setDetailsByKey] = useState<
    Record<string, ReverseGeocodeDetails | null>
  >({});

  useEffect(() => {
    if (stops.length === 0) return undefined;

    let cancelled = false;
    let cursor = 0;
    const worker = async () => {
      while (!cancelled) {
        const index = cursor;
        cursor += 1;
        if (index >= stops.length) return;
        const stop = stops[index];
        const key = stopKey(stop);
        const details = await fetchReverseDetails(stop.lat, stop.lng).catch(() => null);
        if (cancelled) return;
        setDetailsByKey((previous) => ({ ...previous, [key]: details }));
      }
    };

    const workerCount = Math.min(LOOKUP_CONCURRENCY, stops.length);
    void Promise.all(Array.from({ length: workerCount }, () => worker()));

    return () => {
      cancelled = true;
    };
  }, [stops]);

  return useMemo(() => {
    const labels: Record<string, StopLabel> = {};
    for (const stop of stops) {
      const key = stopKey(stop);
      const hasResult = Object.prototype.hasOwnProperty.call(detailsByKey, key);
      const details = hasResult ? detailsByKey[key] : undefined;

      if (stop.placeName) {
        const placeIcon = iconForKind(placeKindFromName(stop.placeName));
        if (!hasResult) {
          labels[stop.id] = {
            title: stop.placeName,
            subtitle: null,
            icon: placeIcon,
            loading: true,
          };
        } else {
          labels[stop.id] = {
            title: stop.placeName,
            subtitle: details ? buildStopSubtitle(details, stop.placeName) : null,
            icon: placeIcon,
            loading: false,
          };
        }
        continue;
      }

      if (!hasResult) {
        labels[stop.id] = { title: null, subtitle: null, icon: "location", loading: true };
        continue;
      }

      if (details) {
        const title = unsavedStopTitle(details) ?? "Unnamed place";
        labels[stop.id] = {
          title,
          subtitle: buildStopSubtitle(details, title),
          icon: "location",
          loading: false,
        };
        continue;
      }

      const nearby = nearestSavedPlace(stop, places);
      labels[stop.id] = {
        title: nearby ? `Near ${nearby.name}` : "Unnamed place",
        subtitle: null,
        icon: "location",
        loading: false,
      };
    }
    return labels;
  }, [stops, places, detailsByKey]);
}
