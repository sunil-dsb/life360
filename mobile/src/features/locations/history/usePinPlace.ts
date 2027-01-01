import { useEffect, useMemo, useState } from "react";

import { haversineMeters } from "../utils/geo";
import type { SavedPlaceLite } from "./dayStory";
import type { HistoryPin } from "./historyPins";
import { fetchReverseDetails } from "./historyReverseGeocode";
import {
  buildStopSubtitle,
  unsavedStopTitle,
  type ReverseGeocodeDetails,
} from "./stopLabelFormat";

export type PinPlaceLabel = {
  title: string | null;
  subtitle: string | null;
  loading: boolean;
};

const DEFAULT_RADIUS_M = 100;
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 2000;

function clampRadius(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_RADIUS_M;
  return Math.max(MIN_RADIUS_M, Math.min(MAX_RADIUS_M, value));
}

function savedPlaceForPin(
  pin: HistoryPin,
  places: SavedPlaceLite[],
): SavedPlaceLite | null {
  let best: SavedPlaceLite | null = null;
  let bestDistance = Infinity;
  for (const place of places) {
    if (
      !Number.isFinite(place.lat) ||
      !Number.isFinite(place.lng) ||
      !Number.isFinite(place.radiusMeters)
    ) {
      continue;
    }
    const distance = haversineMeters(pin.lat, pin.lng, place.lat, place.lng);
    if (distance <= clampRadius(place.radiusMeters) && distance < bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Resolves the place name for a tapped pin. Saved Places win immediately;
 * otherwise the pin coordinate is reverse-geocoded on demand through the
 * shared cache (the same lookup and title rules used by timeline stops).
 */
export function usePinPlace(
  pin: HistoryPin | null,
  places: SavedPlaceLite[],
): PinPlaceLabel {
  const [state, setState] = useState<{
    pinId: string | null;
    details: ReverseGeocodeDetails | null;
    loaded: boolean;
  }>({ pinId: null, details: null, loaded: false });

  const pinId = pin?.id ?? null;
  const pinLat = pin?.lat ?? null;
  const pinLng = pin?.lng ?? null;

  const savedPlace = useMemo(
    () => (pin ? savedPlaceForPin(pin, places) : null),
    [pin, places],
  );

  useEffect(() => {
    if (pinLat == null || pinLng == null) return undefined;
    let cancelled = false;
    fetchReverseDetails(pinLat, pinLng)
      .then((details) => {
        if (!cancelled) {
          setState({ pinId, details, loaded: true });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ pinId, details: null, loaded: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pinId, pinLat, pinLng]);

  if (!pin) return { title: null, subtitle: null, loading: false };

  const hasResult = state.pinId === pin.id && state.loaded;
  const details = hasResult ? state.details : null;

  if (savedPlace) {
    return {
      title: savedPlace.name,
      subtitle: details ? buildStopSubtitle(details, savedPlace.name) : null,
      loading: false,
    };
  }

  if (!hasResult) {
    return { title: null, subtitle: null, loading: true };
  }

  const title = details ? unsavedStopTitle(details) : null;
  if (!title || !details) {
    return { title: "Recorded location", subtitle: null, loading: false };
  }
  return {
    title,
    subtitle: buildStopSubtitle(details, title),
    loading: false,
  };
}
