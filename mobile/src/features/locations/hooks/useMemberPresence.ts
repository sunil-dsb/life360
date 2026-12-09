import { useCallback, useEffect, useRef, useState } from "react";

import { APP_CONFIG } from "@/lib/config";
import { getDevicePresence } from "@/features/locations/services/locations";
import type { DevicePresence } from "@/features/locations/types";

/**
 * Subscribes to a single member's presence ("Here for", place match, status,
 * battery). Polls on an interval and ticks the dwell duration locally so the
 * callout stays current without hammering the server.
 */
export function useMemberPresence(deviceId: string | null) {
  const [presence, setPresence] = useState<DevicePresence | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    if (!deviceId || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const data = (await getDevicePresence(deviceId)) as DevicePresence;
      if (mountedRef.current) setPresence(data);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.warn("Presence load failed:", err.message);
      if (mountedRef.current) setError(err);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    mountedRef.current = true;
    if (!deviceId) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      // Defer the clear so setState isn't invoked synchronously in the effect.
      setTimeout(() => {
        if (mountedRef.current) setPresence(null);
      }, 0);
      return undefined;
    }
    // Defer the initial load out of the effect body as well.
    setTimeout(() => void load(), 0);
    pollRef.current = setInterval(() => void load(), APP_CONFIG.presencePollMs);
    // Tick the dwell duration locally while the member is stationary.
    tickRef.current = setInterval(() => {
      setPresence((p) => {
        if (!p || p.isStale || p.status !== "at_place" || !p.since) return p;
        const mins = Math.round(
          (Date.now() - new Date(p.since).getTime()) / 60000
        );
        return { ...p, durationMinutes: Math.max(p.durationMinutes, mins) };
      });
    }, 30_000);
    return () => {
      mountedRef.current = false;
      if (pollRef.current) clearInterval(pollRef.current);
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [deviceId, load]);

  return { presence, loading, error, refresh: load };
}
