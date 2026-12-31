import { useCallback, useEffect, useRef, useState } from "react";

import { APP_CONFIG } from "@/lib/config";
import {
  getDevDummyPresence,
  isDevDummyUserId,
} from "@/features/locations/dev/devSimulatorStore";
import { getUserPresence } from "@/features/locations/services/locations";
import { useLocationStore } from "@/features/locations/store/locationStore";
import type { MemberPresence } from "@/features/locations/types";

/**
 * Polls one member's presence ("Here for", place match, status, battery)
 * from Supabase and ticks dwell duration locally while stationary.
 */
export function useMemberPresence(userId: string | null) {
  const [presence, setPresence] = useState<MemberPresence | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const load = useCallback(async () => {
    if (!userId || inFlightRef.current) return;
    if (isDevDummyUserId(userId)) {
      if (mountedRef.current) setPresence(getDevDummyPresence(userId));
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const observedAt = Date.now();
      const data = await getUserPresence(userId);
      const locStore = useLocationStore.getState();
      locStore.setMemberSharingPaused(userId, data.sharingPaused === true, observedAt);
      locStore.setMemberMetricSharing(userId, {
        batterySharingPaused: data.batterySharingPaused === true,
        speedSharingPaused: data.speedSharingPaused === true,
      });
      if (mountedRef.current) setPresence(data);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.warn("Presence load failed:", err.message);
      if (mountedRef.current) setError(err);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    mountedRef.current = true;
    if (!userId) {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      if (tickRef.current) clearInterval(tickRef.current);
      tickRef.current = null;
      setTimeout(() => {
        if (mountedRef.current) setPresence(null);
      }, 0);
      return undefined;
    }
    setTimeout(() => void load(), 0);
    pollRef.current = setInterval(() => void load(), APP_CONFIG.presencePollMs);
    tickRef.current = setInterval(() => {
      setPresence((p) => {
        if (!p || p.isStale || p.status !== "at_place" || !p.since) return p;
        const mins = Math.round((Date.now() - new Date(p.since).getTime()) / 60000);
        return { ...p, durationMinutes: Math.max(p.durationMinutes, mins) };
      });
    }, 30_000);
    return () => {
      mountedRef.current = false;
      if (pollRef.current) clearInterval(pollRef.current);
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [userId, load]);

  return { presence, loading, error, refresh: load };
}
