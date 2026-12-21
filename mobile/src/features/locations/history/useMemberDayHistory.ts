import { useCallback, useEffect, useMemo, useState } from "react";

import {
  getDevDummyHistory,
  isDevDummyUserId,
} from "@/features/locations/dev/devSimulatorStore";
import { usePlacesStore } from "@/features/places/store/placesStore";
import { getPlacesForMember } from "@/features/places/services/places";
import type { HistoryPoint } from "../types";
import { getMemberDayHistory } from "../services/locations";
import { getLocalDayRange } from "./historyDate";
import type { SavedPlaceLite } from "./dayStory";

export type MemberDayData = {
  history: HistoryPoint[];
  places: SavedPlaceLite[];
  fetchedAt: number;
};

type RequestState = {
  key: string | null;
  error: Error | null;
  refreshing: boolean;
};

// Session cache keyed by member + local day start. Past days are effectively
// immutable; today is refreshed when revisited.
const dayCache = new Map<string, MemberDayData>();
const MAX_CACHED_DAYS = 14;
const PAST_DAY_STALE_MS = 5 * 60_000;

function cacheSet(key: string, data: MemberDayData) {
  if (dayCache.has(key)) dayCache.delete(key);
  dayCache.set(key, data);
  while (dayCache.size > MAX_CACHED_DAYS) {
    const oldest = dayCache.keys().next().value as string | undefined;
    if (oldest == null) break;
    dayCache.delete(oldest);
  }
}

function devPlaces(): SavedPlaceLite[] {
  return usePlacesStore
    .getState()
    .places.filter(
      (place) =>
        Number.isFinite(place.lat) &&
        Number.isFinite(place.lng) &&
        Number.isFinite(place.radiusMeters),
    )
    .map((place) => ({
      id: place.id,
      name: place.name,
      lat: place.lat,
      lng: place.lng,
      radiusMeters: place.radiusMeters,
    }));
}

async function fetchDay(
  userId: string,
  dayOffset: number,
  start: Date,
  end: Date,
): Promise<MemberDayData> {
  if (isDevDummyUserId(userId)) {
    return {
      history: getDevDummyHistory(userId, dayOffset),
      places: devPlaces(),
      fetchedAt: Date.now(),
    };
  }

  const [history, places] = await Promise.all([
    getMemberDayHistory(userId, start, end),
    getPlacesForMember(userId).catch(() => [] as SavedPlaceLite[]),
  ]);
  return { history, places, fetchedAt: Date.now() };
}

/**
 * Loads one local day of history for a member.
 *
 * - Uses the single-call RPC when migration 0016 is deployed (the service
 *   falls back to paged reads if it is not).
 * - Shows a previously loaded day immediately from the session cache, then
 *   refreshes today or stale past days in the background.
 * - Ignores stale responses when the user switches days quickly.
 */
export function useMemberDayHistory(userId: string | undefined, dayOffset: number) {
  const range = useMemo(() => getLocalDayRange(dayOffset), [dayOffset]);
  const dayKey = range.start.toISOString();
  const key = userId ? `${userId}:${dayKey}` : `anon:${dayKey}`;

  const [reloadToken, setReloadToken] = useState(0);
  const [request, setRequest] = useState<RequestState>({
    key: null,
    error: null,
    refreshing: false,
  });

  const reload = useCallback(() => {
    if (!userId) return;
    dayCache.delete(key);
    setRequest({ key, error: null, refreshing: false });
    setReloadToken((token) => token + 1);
  }, [key, userId]);

  useEffect(() => {
    if (!userId) return undefined;

    const cached = dayCache.get(key) ?? null;
    const isFreshPastDay =
      cached != null &&
      dayOffset > 0 &&
      Date.now() - cached.fetchedAt < PAST_DAY_STALE_MS;
    if (isFreshPastDay) return undefined;

    let cancelled = false;
    void (async () => {
      // Yield first so cached/loading state updates never run synchronously
      // inside the effect body.
      await Promise.resolve();
      if (cancelled) return;

      if (cached) {
        setRequest({ key, error: null, refreshing: true });
      }

      try {
        const data = await fetchDay(userId, dayOffset, range.start, range.end);
        cacheSet(key, data);
        if (!cancelled) {
          setRequest({ key, error: null, refreshing: false });
        }
      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught));
        if (!cancelled) {
          setRequest({ key, error, refreshing: false });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, key, dayOffset, range.start, range.end, reloadToken]);

  const cached = userId ? dayCache.get(key) ?? null : null;
  const sameKey = request.key === key;
  const error = sameKey ? request.error : null;
  const loading = !!userId && cached == null && error == null;
  const refreshing = !!cached && sameKey && request.refreshing;

  return {
    history: cached?.history ?? [],
    places: cached?.places ?? [],
    data: cached,
    loading,
    refreshing,
    error,
    reload,
  };
}
