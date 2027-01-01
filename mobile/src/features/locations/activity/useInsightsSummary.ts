import React from "react";

import type { ActivityRangePreset } from "./activityInsights";
import {
  fetchCircleInsightsSummary,
  type InsightsSummary,
} from "./insightsSummary";

export interface UseInsightsSummaryResult {
  summary: InsightsSummary | null;
  /** True while the first load for this key has no cached value yet. */
  loading: boolean;
  /** True when the RPC returned PGRST202 (migration 0035 not deployed yet). */
  unavailable: boolean;
  error: Error | null;
  retry: () => void;
}

/**
 * Fetches exact server-side insights summary with a tiny in-session cache
 * keyed by circle + place + range + member filter so switching tabs or ranges
 * feels instant.
 */
export function useInsightsSummary(params: {
  circleId: string | null;
  placeId?: string | null;
  preset: ActivityRangePreset;
  memberUserId?: string | null;
}): UseInsightsSummaryResult {
  const { circleId, placeId = null, preset, memberUserId = null } = params;
  const cacheKey = `${circleId ?? ""}|${placeId ?? ""}|${preset}|${memberUserId ?? ""}`;

  const [cache, setCache] = React.useState<Record<string, InsightsSummary>>({});
  const [state, setState] = React.useState<{
    key: string;
    retryKey: number;
    summary: InsightsSummary | null;
    unavailable: boolean;
    error: Error | null;
    done: boolean;
  }>({
    key: cacheKey,
    retryKey: 0,
    summary: null,
    unavailable: false,
    error: null,
    done: false,
  });
  const [retryKey, setRetryKey] = React.useState(0);
  const cached = retryKey === 0 ? (cache[cacheKey] ?? null) : null;

  React.useEffect(() => {
    if (!circleId || cached != null) {
      return undefined;
    }

    let cancelled = false;
    fetchCircleInsightsSummary({
      circleId,
      placeId,
      preset,
      memberUserId,
    })
      .then((res) => {
        if (cancelled) return;
        if (res === null) {
          setState({
            key: cacheKey,
            retryKey,
            summary: null,
            unavailable: true,
            error: null,
            done: true,
          });
          return;
        }
        setCache((prev) => ({ ...prev, [cacheKey]: res }));
        setState({
          key: cacheKey,
          retryKey,
          summary: res,
          unavailable: false,
          error: null,
          done: true,
        });
      })
      .catch((e) => {
        if (cancelled) return;
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Insights summary failed:", err.message);
        setState({
          key: cacheKey,
          retryKey,
          summary: null,
          unavailable: false,
          error: err,
          done: true,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, cached, circleId, placeId, preset, memberUserId, retryKey]);

  const retry = React.useCallback(() => {
    setCache((prev) => {
      if (!(cacheKey in prev)) return prev;
      const next = { ...prev };
      delete next[cacheKey];
      return next;
    });
    setRetryKey((k) => k + 1);
  }, [cacheKey]);

  const isForCurrent = state.key === cacheKey && state.retryKey === retryKey;
  if (!circleId) {
    return {
      summary: null,
      loading: false,
      unavailable: false,
      error: null,
      retry,
    };
  }

  return {
    summary: cached ?? (isForCurrent ? state.summary : null),
    loading: cached == null && (!isForCurrent || !state.done),
    unavailable: state.unavailable,
    error: isForCurrent ? state.error : null,
    retry,
  };
}
