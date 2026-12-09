import { useCallback, useEffect, useRef, useState } from "react";

import { APP_CONFIG } from "@/lib/config";
import { getCirclePresence } from "@/features/locations/services/locations";
import type { DevicePresence } from "@/features/locations/types";

/**
 * Presence for every member of a circle, keyed by deviceId.
 * Only polls while `enabled` (i.e. the circle sheet is open), and ticks the
 * dwell duration locally while members are stationary — same pattern as
 * `useMemberPresence` — so "Here for X" stays current without server load.
 */
export function useCirclePresence(circleId: string | null, enabled: boolean) {
  const [presenceMap, setPresenceMap] = useState<Record<string, DevicePresence>>(
    {}
  );
  const [loading, setLoading] = useState(false);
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
      const data = (await getCirclePresence(circleId)) as DevicePresence[];
      if (mountedRef.current) {
        setPresenceMap(
          Object.fromEntries(data.map((p) => [p.deviceId, p]))
        );
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.warn("Circle presence load failed:", err.message);
      if (mountedRef.current) setError(err);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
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

    // Tick the dwell duration locally while members are stationary.
    tickRef.current = setInterval(() => {
      setPresenceMap((map) => {
        let changed = false;
        const next = { ...map };
        for (const p of Object.values(next)) {
          if (
            !p.isStale &&
            p.status === "at_place" &&
            p.since &&
            Date.now() - new Date(p.since).getTime() >
              p.durationMinutes * 60_000
          ) {
            const mins = Math.round(
              (Date.now() - new Date(p.since).getTime()) / 60000
            );
            next[p.deviceId] = { ...p, durationMinutes: Math.max(p.durationMinutes, mins) };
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

  return { presenceMap, loading, error, refresh: load };
}
