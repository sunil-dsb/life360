import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import type { Camera, MapRef } from "@maplibre/maplibre-react-native";

import type { MemberLocation } from "../types";
import type { FanOverlayItem } from "../components/PinFanOverlay";
import {
  FAN_BOTTOM_EXTENT_DP,
  FAN_TOP_EXTENT_DP,
  GROUP_THRESHOLD_DP,
  computeFanRingGeometry,
  computeFanViewportAdjustment,
  computeTapActionForCluster,
  groupProjectedPins,
  type FanSafeInsets,
  type GroupablePin,
  type PinClusterGroup,
} from "../utils/pinGrouping";

export type ProjectedMemberPin<T extends MemberLocation = MemberLocation> =
  GroupablePin & {
    member: T;
  };

export type ActiveFanState<T extends MemberLocation = MemberLocation> = {
  openId: number;
  clusterId: string;
  spotPoint: { x: number; y: number };
  ringRadius: number;
  items: (FanOverlayItem & { member: T })[];
  memberIds: Set<string>;
  closing: boolean;
};

type UseClusterFanControllerOptions<T extends MemberLocation> = {
  mapRef: React.RefObject<MapRef | null>;
  cameraRef: React.RefObject<React.ComponentRef<typeof Camera> | null>;
  mapReady: boolean;
  members: T[];
  excludeUserIds?: ReadonlySet<string>;
  windowWidth: number;
  windowHeight?: number;
  safeInsets?: FanSafeInsets;
  enabled?: boolean;
  zoomPaddingBottom?: number;
  onSelectMember: (userId: string) => void;
};

function hasValidCoords(m: MemberLocation): boolean {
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
 * Shared map grouping + animated ring fan-out controller used by both
 * Home MapScreen and PlacesScreen.
 *
 * - Recomputes `< 44 dp` groups when pan/zoom ends (`onRegionDidChange`) or members update.
 * - Keeps selected and urgent SOS members excluded and rendered individually on top.
 * - Eases camera in (~500ms) for separable clusters; opens the Reanimated ring
 *   fan-out for exact same-spot clusters and hides the cluster pin until collapse finishes.
 */
export function useClusterFanController<T extends MemberLocation>({
  mapRef,
  cameraRef,
  mapReady,
  members,
  excludeUserIds,
  windowWidth,
  windowHeight = 0,
  safeInsets,
  enabled = true,
  zoomPaddingBottom,
  onSelectMember,
}: UseClusterFanControllerOptions<T>) {
  const [singles, setSingles] = useState<T[]>([]);
  const [clusters, setClusters] = useState<PinClusterGroup<ProjectedMemberPin<T>>[]>([]);
  const [activeFan, setActiveFan] = useState<ActiveFanState<T> | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);

  const layoutSeqRef = useRef(0);
  const tapSeqRef = useRef(0);
  const openIdRef = useRef(0);
  const pendingSelectUserIdRef = useRef<string | null>(null);
  const activeFanRef = useRef<ActiveFanState<T> | null>(null);
  const lastOpenedAtRef = useRef(0);
  const isMapMovingRef = useRef(false);
  const pendingRecomputeRef = useRef(false);
  const movingSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmaticUntilRef = useRef(0);

  useEffect(() => {
    activeFanRef.current = activeFan;
  }, [activeFan]);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mounted) setReduceMotion(val);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (val) => {
      setReduceMotion(val);
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  const validMembers = useMemo(
    () => members.filter(hasValidCoords),
    [members],
  );
  const validMembersRef = useRef(validMembers);
  const excludeUserIdsRef = useRef(excludeUserIds);
  useEffect(() => {
    validMembersRef.current = validMembers;
    excludeUserIdsRef.current = excludeUserIds;
  }, [validMembers, excludeUserIds]);

  const recomputeGroups = useCallback(async () => {
    const map = mapRef.current;
    const currentMembers = validMembersRef.current;

    if (!enabled) {
      setSingles([]);
      setClusters([]);
      return;
    }

    // Before the map view finishes loading (or if < 2 members exist), avoid native
    // project() overhead and place pins individually (selected/excluded last).
    if (!mapReady || !map || currentMembers.length < 2) {
      const excluded = excludeUserIdsRef.current;
      const normal = currentMembers.filter((m) => !excluded?.has(m.userId));
      const priority = currentMembers.filter((m) => excluded?.has(m.userId));
      setSingles([...normal, ...priority]);
      setClusters([]);
      return;
    }

    const seq = ++layoutSeqRef.current;
    try {
      const projected: ProjectedMemberPin<T>[] = await Promise.all(
        currentMembers.map(async (m) => {
          const pt = await map.project([m.lng, m.lat]).catch(() => [NaN, NaN]);
          return {
            userId: m.userId,
            lng: m.lng,
            lat: m.lat,
            x: Array.isArray(pt) && Number.isFinite(pt[0]) ? pt[0] : NaN,
            y: Array.isArray(pt) && Number.isFinite(pt[1]) ? pt[1] : NaN,
            member: m,
          };
        }),
      );
      if (seq !== layoutSeqRef.current) return;

      const grouped = groupProjectedPins(projected, {
        thresholdDp: GROUP_THRESHOLD_DP,
        excludeUserIds: excludeUserIdsRef.current,
      });

      setSingles(grouped.singles.map((s) => s.member));
      setClusters(grouped.clusters);
    } catch {
      // Fallback safely to individual pins until map projection is ready.
      if (seq === layoutSeqRef.current) {
        const excluded = excludeUserIdsRef.current;
        const normal = currentMembers.filter((m) => !excluded?.has(m.userId));
        const priority = currentMembers.filter((m) => excluded?.has(m.userId));
        setSingles([...normal, ...priority]);
        setClusters([]);
      }
    }
  }, [mapRef, mapReady, enabled]);

  const membersSig = useMemo(
    () =>
      validMembers
        .map((m) => `${m.userId}:${m.lat.toFixed(5)},${m.lng.toFixed(5)}`)
        .join("|"),
    [validMembers],
  );
  const excludeSig = useMemo(
    () => (excludeUserIds ? [...excludeUserIds].sort().join(",") : ""),
    [excludeUserIds],
  );

  // Recompute when map becomes ready, viewport changes size, exclusions change, or pins update.
  // While the user is actively pinching/panning, defer member/location updates until gesture settles.
  useEffect(() => {
    const delayMs = excludeSig ? 16 : 50;
    const t = setTimeout(() => {
      if (isMapMovingRef.current) {
        pendingRecomputeRef.current = true;
        return;
      }
      void recomputeGroups();
    }, delayMs);
    return () => clearTimeout(t);
  }, [mapReady, enabled, windowWidth, windowHeight, membersSig, excludeSig, recomputeGroups]);

  // Immediately clear any open fan if clustering becomes disabled (e.g. Places wizard mode).
  useEffect(() => {
    if (!enabled) {
      ++tapSeqRef.current;
      isMapMovingRef.current = false;
      pendingRecomputeRef.current = false;
      const t = setTimeout(() => {
        pendingSelectUserIdRef.current = null;
        setActiveFan(null);
      }, 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [enabled]);

  useEffect(() => {
    return () => {
      if (movingSafetyTimerRef.current) {
        clearTimeout(movingSafetyTimerRef.current);
      }
    };
  }, []);

  const dismissFan = useCallback((): boolean => {
    ++tapSeqRef.current;
    const current = activeFanRef.current;
    if (!current) return false;
    if (!current.closing) {
      setActiveFan((prev) => (prev ? { ...prev, closing: true } : null));
    }
    return true;
  }, []);

  const handleCloseAnimationEnd = useCallback(() => {
    const pendingUserId = pendingSelectUserIdRef.current;
    pendingSelectUserIdRef.current = null;
    setActiveFan(null);
    if (pendingUserId) {
      onSelectMember(pendingUserId);
    }
    void recomputeGroups();
  }, [onSelectMember, recomputeGroups]);

  const handleSelectFromFan = useCallback(
    (userId: string) => {
      const current = activeFanRef.current;
      if (!current || current.closing) return;
      pendingSelectUserIdRef.current = userId;
      setActiveFan((prev) => (prev ? { ...prev, closing: true } : null));
    },
    [],
  );

  const safeTop = safeInsets?.top;
  const safeRight = safeInsets?.right;
  const safeBottom = safeInsets?.bottom ?? zoomPaddingBottom;
  const safeLeft = safeInsets?.left;

  const handleClusterPress = useCallback(
    (cluster: PinClusterGroup<ProjectedMemberPin<T>>) => {
      const map = mapRef.current;
      if (!map) return;

      const tapSeq = ++tapSeqRef.current;

      void (async () => {
        try {
          const currentZoom = await map.getZoom().catch(() => 15);
          if (tapSeq !== tapSeqRef.current) return;

          const safeCurrentZoom = Number.isFinite(currentZoom) ? currentZoom : 15;
          const action = computeTapActionForCluster(
            cluster.members.map((m) => ({ lng: m.lng, lat: m.lat })),
            safeCurrentZoom,
          );

          if (action.type === "zoom") {
            setActiveFan(null);
            programmaticUntilRef.current = Date.now() + 620;
            cameraRef.current?.easeTo({
              center: action.center,
              zoom: action.zoom,
              duration: 500,
              ...(zoomPaddingBottom != null
                ? { padding: { bottom: zoomPaddingBottom } }
                : {}),
            });
            return;
          }

          const projectedSpot = await map
            .project(action.center)
            .catch(() => null);
          if (tapSeq !== tapSeqRef.current) return;

          let spotPoint =
            projectedSpot &&
            Number.isFinite(projectedSpot[0]) &&
            Number.isFinite(projectedSpot[1])
              ? { x: projectedSpot[0], y: projectedSpot[1] }
              : cluster.screenPoint;

          const resolvedBottomInset = safeBottom ?? 92;
          const resolvedTopInset = safeTop ?? 80;
          const availableHeight =
            windowHeight > 0
              ? Math.max(
                  FAN_TOP_EXTENT_DP + FAN_BOTTOM_EXTENT_DP + 120,
                  windowHeight - resolvedTopInset - resolvedBottomInset,
                )
              : undefined;

          const geometry = computeFanRingGeometry(cluster.members.length, {
            screenWidth: windowWidth,
            availableHeight,
          });

          if (windowHeight > 0 && windowWidth > 0 && cameraRef.current) {
            const adj = computeFanViewportAdjustment(
              spotPoint,
              geometry,
              { width: windowWidth, height: windowHeight },
              {
                top: safeTop,
                right: safeRight,
                bottom: safeBottom,
                left: safeLeft,
              },
            );
            if (adj.needsPan) {
              const currentCenter = await map.getCenter().catch(() => null);
              const centerPt = currentCenter
                ? await map.project(currentCenter).catch(() => null)
                : null;
              const baseCenterX =
                centerPt && Number.isFinite(centerPt[0]) ? centerPt[0] : windowWidth / 2;
              const baseCenterY =
                centerPt && Number.isFinite(centerPt[1]) ? centerPt[1] : windowHeight / 2;
              const targetScreenCenter: [number, number] = [
                baseCenterX - adj.dx,
                baseCenterY - adj.dy,
              ];
              const nextCenter = await map
                .unproject(targetScreenCenter)
                .catch(() => null);
              if (tapSeq !== tapSeqRef.current) return;
              if (
                nextCenter &&
                Number.isFinite(nextCenter[0]) &&
                Number.isFinite(nextCenter[1])
              ) {
                programmaticUntilRef.current = Date.now() + 340;
                cameraRef.current.easeTo({
                  center: nextCenter,
                  zoom: safeCurrentZoom,
                  duration: 220,
                });
                await new Promise<void>((r) => {
                  setTimeout(r, 235);
                });
                if (tapSeq !== tapSeqRef.current) return;
                const updatedSpot = await map
                  .project(action.center)
                  .catch(() => null);
                if (tapSeq !== tapSeqRef.current) return;
                if (
                  updatedSpot &&
                  Number.isFinite(updatedSpot[0]) &&
                  Number.isFinite(updatedSpot[1])
                ) {
                  spotPoint = { x: updatedSpot[0], y: updatedSpot[1] };
                }
              }
            }
          }

          const items = cluster.members.map((m, idx) => ({
            userId: m.userId,
            displayName: m.member.displayName,
            avatarUrl: m.member.avatarUrl ?? null,
            member: m.member,
            dx: geometry.slots[idx]?.dx ?? 0,
            dy: geometry.slots[idx]?.dy ?? 0,
          }));

          pendingSelectUserIdRef.current = null;
          lastOpenedAtRef.current = Date.now();
          const openId = ++openIdRef.current;
          setActiveFan({
            openId,
            clusterId: cluster.id,
            spotPoint,
            ringRadius: geometry.radius,
            items,
            memberIds: new Set(cluster.members.map((m) => m.userId)),
            closing: false,
          });
        } catch {
          // Ignore projection failure on transient unmount.
        }
      })();
    },
    [
      mapRef,
      cameraRef,
      windowWidth,
      windowHeight,
      safeTop,
      safeRight,
      safeBottom,
      safeLeft,
      zoomPaddingBottom,
    ],
  );

  const markMapMoving = useCallback(() => {
    isMapMovingRef.current = true;
    if (movingSafetyTimerRef.current) {
      clearTimeout(movingSafetyTimerRef.current);
    }
    movingSafetyTimerRef.current = setTimeout(() => {
      isMapMovingRef.current = false;
      if (pendingRecomputeRef.current) {
        pendingRecomputeRef.current = false;
        void recomputeGroups();
      }
    }, 1200);
  }, [recomputeGroups]);

  const onRegionWillChange = useCallback(
    (userInteraction?: boolean) => {
      markMapMoving();
      const now = Date.now();
      if (now < programmaticUntilRef.current) return;
      if (userInteraction === false) return;
      ++tapSeqRef.current;
      if (!activeFanRef.current || activeFanRef.current.closing) return;
      if (now - lastOpenedAtRef.current < 80) return;
      dismissFan();
    },
    [dismissFan, markMapMoving],
  );

  const onRegionIsChanging = useCallback(
    (userInteraction?: boolean) => {
      markMapMoving();
      const now = Date.now();
      if (now < programmaticUntilRef.current) return;
      if (userInteraction === false) return;
      if (!activeFanRef.current || activeFanRef.current.closing) return;
      if (now - lastOpenedAtRef.current < 120) return;
      dismissFan();
    },
    [dismissFan, markMapMoving],
  );

  const onRegionDidChange = useCallback(() => {
    isMapMovingRef.current = false;
    pendingRecomputeRef.current = false;
    if (movingSafetyTimerRef.current) {
      clearTimeout(movingSafetyTimerRef.current);
      movingSafetyTimerRef.current = null;
    }
    void recomputeGroups();
  }, [recomputeGroups]);

  // Hide ANY cluster containing members currently expanded inside the open fan,
  // plus their individual singles, so live updates can't spawn duplicate clusters underneath.
  const visibleClusters = useMemo(
    () =>
      activeFan
        ? clusters.filter(
            (c) =>
              c.id !== activeFan.clusterId &&
              !c.members.some((m) => activeFan.memberIds.has(m.userId)),
          )
        : clusters,
    [clusters, activeFan],
  );

  const visibleSingles = useMemo(
    () =>
      activeFan
        ? singles.filter((m) => !activeFan.memberIds.has(m.userId))
        : singles,
    [singles, activeFan],
  );

  return {
    singles: visibleSingles,
    clusters: visibleClusters,
    activeFan,
    reduceMotion,
    handleClusterPress,
    handleSelectFromFan,
    dismissFan,
    handleCloseAnimationEnd,
    onRegionWillChange,
    onRegionIsChanging,
    onRegionDidChange,
  };
}
