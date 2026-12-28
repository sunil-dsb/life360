import React from "react";

import { getCircleActivity } from "@/features/locations/services/locations";
import type { CircleActivityItem } from "@/features/locations/types";
import { ACTIVITY_PAGE_SIZE, mergeActivityPages } from "./activityInsights";

export interface UseActivityEventsResult {
  events: CircleActivityItem[];
  loading: boolean;
  loadingOlder: boolean;
  /** True when the last fetched page was short. No older rows exist then. */
  exhausted: boolean;
  error: Error | null;
  loadOlder: () => void;
  retry: () => void;
}

/**
 * Cumulative paging over get_circle_activity: first page of 100, then each
 * `loadOlder()` appends the next older 100 using the oldest loaded event as
 * the keyset cursor. Loaded rows stay visible if a later page fails.
 */
export function useActivityEvents(
  circleId: string | null,
  placeId?: string | null,
  pageSize: number = ACTIVITY_PAGE_SIZE,
): UseActivityEventsResult {
  const [events, setEvents] = React.useState<CircleActivityItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const [exhausted, setExhausted] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  const [retryKey, setRetryKey] = React.useState(0);

  const eventsRef = React.useRef<CircleActivityItem[]>([]);
  const loadingOlderRef = React.useRef(false);
  const exhaustedRef = React.useRef(false);

  React.useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  React.useEffect(() => {
    exhaustedRef.current = exhausted;
  }, [exhausted]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      if (!circleId) {
        if (!cancelled) {
          setEvents([]);
          setExhausted(false);
          setLoading(false);
        }
        return;
      }
      setLoading(true);
      try {
        const rows = await getCircleActivity({
          circleId,
          placeId: placeId ?? null,
          limit: pageSize,
        });
        if (cancelled) return;
        setEvents(mergeActivityPages([], rows));
        setExhausted(rows.length < pageSize);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Activity events failed:", err.message);
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circleId, placeId, pageSize, retryKey]);

  const loadOlder = React.useCallback(() => {
    if (!circleId || loadingOlderRef.current || exhaustedRef.current) return;
    const loaded = eventsRef.current;
    const oldest = loaded[loaded.length - 1];
    if (!oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setError(null);
    (async () => {
      try {
        const rows = await getCircleActivity({
          circleId,
          placeId: placeId ?? null,
          limit: pageSize,
          beforeCreatedAt: oldest.occurredAt,
          beforeKey: oldest.eventKey,
        });
        setEvents((current) => mergeActivityPages(current, rows));
        if (rows.length < pageSize) setExhausted(true);
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Loading older activity failed:", err.message);
        setError(err);
      } finally {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    })();
  }, [circleId, placeId, pageSize]);

  const retry = React.useCallback(() => {
    setError(null);
    setRetryKey((key) => key + 1);
  }, []);

  return { events, loading, loadingOlder, exhausted, error, loadOlder, retry };
}
