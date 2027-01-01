import { useCallback, useEffect, useRef, useState } from "react";

import { APP_CONFIG } from "@/lib/config";
import { getCirclePresence } from "@/features/locations/services/locations";
import { useLocationStore } from "@/features/locations/store/locationStore";
import type { MemberPresence } from "@/features/locations/types";

/**
 * Polls presence for every member of a circle from Supabase, keyed by userId.
 * Only polls while `enabled` (circle sheet open) and ticks dwell locally.
 */
export function useCirclePresence(circleId: string | null, enabled: boolean) {
  const [presenceMap, setPresenceMap] = useState<Record<string, MemberPresence>>({});
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    if (!circleId || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const observedAt = Date.now();
      const data = await getCirclePresence(circleId);
      const setSharingPaused = useLocationStore.getState().setMemberSharingPaused;
      const setMetricSharing = useLocationStore.getState().setMemberMetricSharing;
      for (const p of data) {
        setSharingPaused(p.userId, p.sharingPaused === true, observedAt);
        setMetricSharing(p.userId, {
          batterySharingPaused: p.batterySharingPaused === true,
          speedSharingPaused: p.speedSharingPaused === true,
        });
      }
      if (mountedRef.current) {
        setPresenceMap(Object.fromEntries(data.map((p) => [p.userId, p])));
        setLoaded(true);
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.warn("Circle presence load failed:", err.message);
      if (mountedRef.current) setError(err);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [circleId]);

  useEffect(() => {
    mountedRef.current = true;

    if (!circleId || !enabled) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      return undefined;
    }

    setTimeout(() => void load(), 0);
    pollRef.current = setInterval(() => void load(), APP_CONFIG.presencePollMs);

    tickRef.current = setInterval(() => {
      setPresenceMap((map) => {
        let changed = false;
        const next = { ...map };
        for (const p of Object.values(next)) {
          if (
            !p.isStale &&
            p.status === "at_place" &&
            p.since &&
            Date.now() - new Date(p.since).getTime() > p.durationMinutes * 60_000
          ) {
            const mins = Math.round((Date.now() - new Date(p.since).getTime()) / 60000);
            next[p.userId] = { ...p, durationMinutes: Math.max(p.durationMinutes, mins) };
            changed = true;
          }
        }
        return changed ? next : map;
      });
    }, 30_000);

    return () => {
      mountedRef.current = false;
      if (pollRef.current) clearInterval(pollRef.current);
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [circleId, enabled, load]);

  return { presenceMap, loading, loaded, error, refresh: load };
}
