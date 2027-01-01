import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import type { MapRef } from "@maplibre/maplibre-react-native";

import { haversineMeters } from "../utils/geo";
import {
  buildThreadGeoJson,
  computePinLayout,
  FAN_TOP_MARGIN,
  SAME_SPOT_PEEK_MIN_ZOOM,
  type ActiveThreadEndpoint,
  type PinOffset,
  type ThreadedPinPlacement,
} from "../utils/pinLayout";

export interface PinThreadMemberInput {
  userId: string;
  lat: number;
  lng: number;
}

type ResolvedPinState = {
  userId: string;
  rawLngLat: [number, number];
  dotLngLat: [number, number];
  attachLngLat: [number, number];
  offset: PinOffset;
};

type UsePinThreadsLayoutOptions = {
  mapRef: React.RefObject<MapRef | null>;
  mapReady: boolean;
  members: PinThreadMemberInput[];
  selectedMemberId: string | null;
  windowWidth: number;
  topMargin?: number;
  enabled?: boolean;
};

const GPS_JITTER_DEADBAND_M = 3;
const FAN_ANIM_DURATION_MS = 210;
const COLLAPSE_ANIM_DURATION_MS = 150;
const FAST_ZOOM_SNAP_BELOW = 13.0;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) * (1 - t) * (1 - t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpLngLat(
  a: [number, number],
  b: [number, number],
  t: number,
): [number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

function statesPracticallyEqual(
  a: Record<string, ResolvedPinState>,
  b: Record<string, ResolvedPinState>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    const av = a[k];
    const bv = b[k];
    if (!bv) return false;
    if (
      Math.abs(av.offset.x - bv.offset.x) > 0.6 ||
      Math.abs(av.offset.y - bv.offset.y) > 0.6
    ) {
      return false;
    }
    if (
      haversineMeters(av.rawLngLat[1], av.rawLngLat[0], bv.rawLngLat[1], bv.rawLngLat[0]) > 0.5 ||
      haversineMeters(av.dotLngLat[1], av.dotLngLat[0], bv.dotLngLat[1], bv.dotLngLat[0]) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

function hasValidCoords(m: PinThreadMemberInput): boolean {
  return (
    m.lat != null &&
    m.lng != null &&
    Number.isFinite(m.lat) &&
    Number.isFinite(m.lng) &&
    m.lat !== 0 &&
    m.lng !== 0
  );
}

/**
 * Coordinates street-zoom pin fanning, exact GPS pinpoint micro-offsets,
 * non-crossing curved Bezier threads, 3m GPS deadband filtering, and
 * frame-locked expand/collapse transitions for both MapScreen and PlacesScreen.
 */
export function usePinThreadsLayout({
  mapRef,
  mapReady,
  members,
  selectedMemberId,
  windowWidth,
  topMargin = FAN_TOP_MARGIN,
  enabled = true,
}: UsePinThreadsLayoutOptions) {
  const [renderedMap, setRenderedMap] = useState<Record<string, ResolvedPinState>>({});
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(() => new Set());

  const layoutSeqRef = useRef(0);
  const lastZoomRef = useRef<number | null>(null);
  const targetMapRef = useRef<Record<string, ResolvedPinState>>({});
  const renderedMapRef = useRef<Record<string, ResolvedPinState>>({});
  const animFrameRef = useRef<number | null>(null);
  const reduceMotionRef = useRef(false);
  const settledGpsRef = useRef<Record<string, { lat: number; lng: number }>>({});

  // Latest valid members accessible inside async callbacks without stale closures.
  const validMembers = useMemo(
    () => members.filter(hasValidCoords),
    [members],
  );
  const validMembersRef = useRef<PinThreadMemberInput[]>(validMembers);
  useEffect(() => {
    validMembersRef.current = validMembers;
  }, [validMembers]);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (mounted) reduceMotionRef.current = v;
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => {
      reduceMotionRef.current = v;
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  const cancelOngoingAnim = useCallback(() => {
    if (animFrameRef.current != null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelOngoingAnim(), [cancelOngoingAnim]);

  const animateToTarget = useCallback(
    (
      nextTarget: Record<string, ResolvedPinState>,
      durationOverride?: number,
    ) => {
      if (statesPracticallyEqual(targetMapRef.current, nextTarget)) {
        return;
      }
      targetMapRef.current = nextTarget;
      cancelOngoingAnim();

      const startSnapshot = renderedMapRef.current;
      const startKeys = Object.keys(startSnapshot);
      const nextKeys = Object.keys(nextTarget);

      if (startKeys.length === 0 && nextKeys.length === 0) {
        return;
      }

      const isPureCollapse = nextKeys.length === 0;
      const duration =
        durationOverride != null
          ? durationOverride
          : reduceMotionRef.current
            ? 0
            : isPureCollapse
              ? COLLAPSE_ANIM_DURATION_MS
              : FAN_ANIM_DURATION_MS;

      if (duration <= 0) {
        renderedMapRef.current = nextTarget;
        setRenderedMap(nextTarget);
        setCollapsingIds(new Set());
        return;
      }

      // Build aligned start & end maps covering both expanding and collapsing pins
      // so pins stay in threaded pill styling until collapse finishes.
      const allIds = new Set([...startKeys, ...nextKeys]);
      const animStart: Record<string, ResolvedPinState> = {};
      const animEnd: Record<string, ResolvedPinState> = {};
      const leaving = new Set<string>();

      for (const id of allIds) {
        const s = startSnapshot[id];
        const e = nextTarget[id];
        if (s && e) {
          // Rebase start geo coords if member shifted slightly so Marker lngLat stays glued.
          const dLng = e.rawLngLat[0] - s.rawLngLat[0];
          const dLat = e.rawLngLat[1] - s.rawLngLat[1];
          animStart[id] = {
            userId: id,
            rawLngLat: e.rawLngLat,
            dotLngLat: [s.dotLngLat[0] + dLng, s.dotLngLat[1] + dLat],
            attachLngLat: [s.attachLngLat[0] + dLng, s.attachLngLat[1] + dLat],
            offset: s.offset,
          };
          animEnd[id] = e;
        } else if (!s && e) {
          animStart[id] = {
            userId: id,
            rawLngLat: e.rawLngLat,
            dotLngLat: e.rawLngLat,
            attachLngLat: e.rawLngLat,
            offset: { x: 0, y: 0 },
          };
          animEnd[id] = e;
        } else if (s && !e) {
          leaving.add(id);
          animStart[id] = s;
          animEnd[id] = {
            userId: id,
            rawLngLat: s.rawLngLat,
            dotLngLat: s.rawLngLat,
            attachLngLat: s.rawLngLat,
            offset: { x: 0, y: 0 },
          };
        }
      }

      setCollapsingIds(leaving);
      const startedAt = Date.now();

      const step = () => {
        const elapsed = Date.now() - startedAt;
        const rawT = Math.min(1, elapsed / duration);
        const eased = easeOutCubic(rawT);

        if (rawT >= 1) {
          animFrameRef.current = null;
          renderedMapRef.current = nextTarget;
          setRenderedMap(nextTarget);
          setCollapsingIds(new Set());
          return;
        }

        const frame: Record<string, ResolvedPinState> = {};
        for (const id of allIds) {
          const a = animStart[id];
          const b = animEnd[id];
          frame[id] = {
            userId: id,
            rawLngLat: b.rawLngLat,
            dotLngLat: lerpLngLat(a.dotLngLat, b.dotLngLat, eased),
            attachLngLat: lerpLngLat(a.attachLngLat, b.attachLngLat, eased),
            offset: {
              x: lerp(a.offset.x, b.offset.x, eased),
              y: lerp(a.offset.y, b.offset.y, eased),
            },
          };
        }
        renderedMapRef.current = frame;
        setRenderedMap(frame);
        animFrameRef.current = requestAnimationFrame(step);
      };

      animFrameRef.current = requestAnimationFrame(step);
    },
    [cancelOngoingAnim],
  );

  const recomputePinLayout = useCallback(
    async (knownZoom?: number) => {
      const map = mapRef.current;
      if (!mapReady || !map) return;
      const seq = ++layoutSeqRef.current;

      const currentMembers = validMembersRef.current;
      if (!enabled || currentMembers.length < 2) {
        if (seq === layoutSeqRef.current) {
          animateToTarget({});
        }
        return;
      }

      try {
        const zoom =
          knownZoom != null && Number.isFinite(knownZoom)
            ? knownZoom
            : await map.getZoom();
        if (seq !== layoutSeqRef.current) return;
        lastZoomRef.current = zoom;

        if (zoom < SAME_SPOT_PEEK_MIN_ZOOM) {
          animateToTarget({}, zoom < FAST_ZOOM_SNAP_BELOW ? 0 : undefined);
          return;
        }

        const projected = await Promise.all(
          currentMembers.map(async (m) => {
            const p = await map.project([m.lng, m.lat]);
            return { userId: m.userId, lng: m.lng, lat: m.lat, x: p[0], y: p[1] };
          }),
        );
        if (seq !== layoutSeqRef.current) return;

        const layout = computePinLayout(projected, windowWidth, zoom, topMargin);
        const threadedList: ThreadedPinPlacement[] = Object.values(layout.threaded);
        if (threadedList.length === 0) {
          animateToTarget({});
          return;
        }

        const resolvedEntries = await Promise.all(
          threadedList.map(async (item): Promise<ResolvedPinState> => {
            const dotMovedDp = Math.hypot(
              item.dotPx.x - item.rawPx.x,
              item.dotPx.y - item.rawPx.y,
            );
            const [dotLngLat, attachLngLat] = await Promise.all([
              dotMovedDp > 0.5
                ? map.unproject([item.dotPx.x, item.dotPx.y])
                : Promise.resolve(item.rawLngLat),
              map.unproject([item.attachPx.x, item.attachPx.y]),
            ]);
            return {
              userId: item.userId,
              rawLngLat: item.rawLngLat,
              dotLngLat: [dotLngLat[0], dotLngLat[1]],
              attachLngLat: [attachLngLat[0], attachLngLat[1]],
              offset: item.offset,
            };
          }),
        );
        if (seq !== layoutSeqRef.current) return;

        const nextTarget: Record<string, ResolvedPinState> = {};
        for (const entry of resolvedEntries) {
          nextTarget[entry.userId] = entry;
        }
        animateToTarget(nextTarget);
      } catch {
        // Projection / map native handle not ready yet; next settle retries cleanly.
      }
    },
    [mapRef, mapReady, enabled, windowWidth, topMargin, animateToTarget],
  );

  // Trigger layout on initial map ready, resize, or enabled flip.
  useEffect(() => {
    if (!mapReady) return;
    if (!enabled) {
      layoutSeqRef.current++;
      animateToTarget({}, 0);
      return;
    }
    const t = setTimeout(() => void recomputePinLayout(), 0);
    return () => clearTimeout(t);
  }, [mapReady, enabled, windowWidth, topMargin, recomputePinLayout, animateToTarget]);

  // Trigger layout on member membership change or > 3m GPS movement (suppresses indoor jitter).
  const [settledGpsKey, setSettledGpsKey] = useState("");
  useEffect(() => {
    const prev = settledGpsRef.current;
    const nextIds = validMembers.map((m) => m.userId).sort();
    const prevIds = Object.keys(prev).sort();
    const sameSet =
      nextIds.length === prevIds.length &&
      nextIds.every((id, idx) => id === prevIds[idx]);

    let movedSignificantly = !sameSet;
    if (!movedSignificantly) {
      for (const m of validMembers) {
        const old = prev[m.userId];
        if (!old || haversineMeters(old.lat, old.lng, m.lat, m.lng) > GPS_JITTER_DEADBAND_M) {
          movedSignificantly = true;
          break;
        }
      }
    }

    if (!movedSignificantly) return;
    const updated: Record<string, { lat: number; lng: number }> = {};
    for (const m of validMembers) {
      updated[m.userId] = { lat: m.lat, lng: m.lng };
    }
    settledGpsRef.current = updated;
    const nextKey = nextIds
      .map((id) => `${id}:${updated[id].lat.toFixed(5)},${updated[id].lng.toFixed(5)}`)
      .join("|");
    const frameId = setTimeout(() => setSettledGpsKey(nextKey), 0);
    return () => clearTimeout(frameId);
  }, [validMembers]);

  useEffect(() => {
    if (!mapReady || !enabled) return;
    const t = setTimeout(() => void recomputePinLayout(), 160);
    return () => clearTimeout(t);
  }, [settledGpsKey, mapReady, enabled, recomputePinLayout]);

  const onRegionIsChanging = useCallback(
    (zoom?: number) => {
      if (zoom == null || !Number.isFinite(zoom)) return;
      const wasPeekZoom =
        lastZoomRef.current != null &&
        lastZoomRef.current >= SAME_SPOT_PEEK_MIN_ZOOM;
      lastZoomRef.current = zoom;

      if (!enabled) return;

      if (zoom < SAME_SPOT_PEEK_MIN_ZOOM) {
        const hasTarget = Object.keys(targetMapRef.current).length > 0;
        if (hasTarget || wasPeekZoom) {
          layoutSeqRef.current++;
          animateToTarget({}, zoom < FAST_ZOOM_SNAP_BELOW ? 0 : undefined);
        }
      } else if (!wasPeekZoom) {
        void recomputePinLayout(zoom);
      }
    },
    [enabled, animateToTarget, recomputePinLayout],
  );

  const onRegionDidChange = useCallback(
    (zoom?: number) => {
      if (!enabled) return;
      void recomputePinLayout(zoom != null && Number.isFinite(zoom) ? zoom : undefined);
    },
    [enabled, recomputePinLayout],
  );

  const pinOffsets = useMemo(() => {
    const out: Record<string, PinOffset> = {};
    for (const [id, st] of Object.entries(renderedMap)) {
      out[id] = st.offset;
    }
    return out;
  }, [renderedMap]);

  const threadedUserIds = useMemo(() => {
    const ids = new Set<string>(Object.keys(renderedMap));
    for (const id of collapsingIds) ids.add(id);
    return ids;
  }, [renderedMap, collapsingIds]);

  const threadGeoJson = useMemo(() => {
    const endpoints: ActiveThreadEndpoint[] = Object.values(renderedMap).map((st) => ({
      userId: st.userId,
      dotLngLat: st.dotLngLat,
      attachLngLat: st.attachLngLat,
      isSelected: selectedMemberId === st.userId,
    }));
    return buildThreadGeoJson(endpoints);
  }, [renderedMap, selectedMemberId]);

  return {
    pinOffsets,
    threadedUserIds,
    threadGeoJson,
    onRegionIsChanging,
    onRegionDidChange,
  };
}
