import { useRouter, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import * as Battery from "expo-battery";
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Linking,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { Map, Camera, Marker, GeoJSONSource, Layer, type MapRef } from "@maplibre/maplibre-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  GlassBlurTarget,
  GlassIconButton,
  GlassPill,
  GlassSheet,
} from "@/shared/components";
import {
  GLASS_PURPLE,
  GLASS_INK,
  GLASS_INK_ON_PURPLE,
  GLASS_INK_MUTED,
} from "@/shared/theme/glass";
import { MAP_STYLE_SATELLITE, MAP_STYLE_STREETS } from "@/lib/mapStyles";
import { APP_CONFIG } from "@/lib/config";
import { getCircle as apiGetCircle, getMyCircles } from "@/features/circles/services/circles";
import {
  DEFAULT_CIRCLE_ICON,
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import { sendLocationsBatch } from "@/features/locations/services/locations";
import { getCurrentUserId, supabase } from "@/lib/supabase";
import { useLocationStore } from "@/features/locations/store/locationStore";
import {
  getCircleId,
  setCircleId,
  getSharingPaused,
  enqueueOfflinePoints,
  getOfflineQueue,
  removeOfflineQueueItem,
  getOfflineQueueCount,
  getLastSentLocation,
  setLastSentLocation,
} from "@/lib/db";
import {
  applySharingPaused,
  startBackgroundSharing,
} from "@/features/locations/services/sharing";
import {
  CircleMenu,
  MembersSheet,
  ActivitySheet,
  SosSheet,
  SosAlertDialog,
  MemberPin,
  MemberClusterPin,
  MemberCallout,
  MemberSheet,
  ClusterMembersSheet,
} from "@/features/locations/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useConnectionStore } from "@/shared/store/connectionStore";
import { useMemberPresence } from "@/features/locations/hooks/useMemberPresence";
import { useReverseGeocode } from "@/features/locations/hooks/useReverseGeocode";
import { circlePolygon, haversineMeters } from "@/features/locations/utils/geo";
import {
  buildLeaderLinesFeatureCollection,
  computePinLayout,
  type LeaderLine,
  type PinCluster,
  type PinOffset,
} from "@/features/locations/utils/pinLayout";
import { usePermissionStore } from "@/features/permissions/store/permissionStore";
import { PermissionSetup } from "@/features/permissions/components/PermissionSetup";
import { PermissionReminderBanner, buildReasons } from "@/features/permissions/components/PermissionReminderBanner";
import { PermissionChecklistSheet } from "@/features/permissions/components/PermissionChecklistSheet";

const MAX_QUEUE_SIZE = 200;
const WATCH_DISTANCE_INTERVAL = 0; // meters , time-based, live feel
const WATCH_TIME_INTERVAL = 3000; // ms , 3s sampling

const flushOfflineQueue = async (_userId: string) => {
  try {
    // Paused sharing: never send queued points.
    if (await getSharingPaused().catch(() => false)) return;
    const count = await getOfflineQueueCount();
    if (count === 0) return;

    const queued = await getOfflineQueue();
    const batch: {
      lat: number;
      lng: number;
      batteryLevel?: number;
      isCharging?: boolean;
      recordedAt?: string;
    }[] = [];
    const toDelete: number[] = [];

    for (const q of queued) {
      try {
        const parsed = JSON.parse(q.points) as {
          lat: number;
          lng: number;
          batteryLevel?: number;
          isCharging?: boolean;
          recordedAt?: string;
        }[];
        batch.push(...parsed);
        toDelete.push(q.id);
      } catch {
        // Skip malformed entries , drop them so they can't block the queue.
        await removeOfflineQueueItem(q.id);
      }
    }

    if (batch.length > 0) {
      // Only remove successfully-sent rows; on failure everything stays queued.
      await sendLocationsBatch(batch);
      for (const id of toDelete) {
        await removeOfflineQueueItem(id);
      }
    }
  } catch (e) {
    console.error("Failed to flush offline queue:", e instanceof Error ? e.message : e);
  }
};

export default function MapScreen() {
  const router = useRouter();
  const cameraRef = useRef<React.ComponentRef<typeof Camera>>(null);
  const mapRef = useRef<MapRef | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const centeredOnce = useRef(false);
  const [circleId, setCircleIdState] = useState<string | null>(null);
  const [circleName, setCircleNameState] = useState<string | null>(null);
  const [circleIcon, setCircleIcon] = useState<CircleIcon>(DEFAULT_CIRCLE_ICON);
  const [circleInviteCode, setCircleInviteCodeState] = useState<string | null>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [appState, setAppState] = useState<AppStateStatus>("active");
  const [mapReady, setMapReady] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [locatingStage, setLocatingStage] = useState<"initial" | "stalled" | "gpsOff" | null>(null);
  const [providerStatus, setProviderStatus] = useState<Location.LocationProviderStatus | null>(null);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);

  // Screen-space pin layout: fanned offsets for colliding pins, cluster
  // pins for dense groups, and leader stems back to true coordinates.
  // Keeping the previous layout while recomputing avoids pin flicker.
  const [pinLayout, setPinLayout] = useState<{
    offsets: Record<string, PinOffset>;
    clusters: (PinCluster & { lng: number; lat: number })[];
    clusteredUserIds: Record<string, string>;
  }>({ offsets: {}, clusters: [], clusteredUserIds: {} });
  const [leaderLines, setLeaderLines] = useState<GeoJSON.FeatureCollection | null>(null);
  const [clusterSelection, setClusterSelection] = useState<string | null>(null);
  const layoutSeqRef = useRef(0);
  const { width: windowWidth } = useWindowDimensions();

  const mountedRef = useRef(false);
  const hasLocationRef = useRef(!!location);
  const isRetryingRef = useRef(false);
  const [satellite, setSatellite] = useState(false);
  const [activePanel, setActivePanel] = useState<"members" | "activity" | "sos" | "circle-menu" | "member" | "cluster-members" | null>(null);
  const insets = useSafeAreaInsets();
  const [cameraKey, setCameraKey] = useState(0);

  // Incoming SOS alert shown to circle members (never the sender).
  const [sosAlert, setSosAlert] = useState<{
    userId: string;
    displayName: string | null;
    lat: number;
    lng: number;
    receivedAt: number;
  } | null>(null);
  const lastSosRef = useRef<{ userId: string; receivedAt: number } | null>(null);
  const circleMemberIdsRef = useRef<Set<string>>(new Set());

  // Sharing pause state.
  const [sharingPaused, setSharingPaused] = useState(false);
  const [bgPermissionMissing, setBgPermissionMissing] = useState(false);

  // Permission setup + reminder state.
  const permissionSetupDone = usePermissionStore((s) => s.setupDone);
  const [showReminderBanner, setShowReminderBanner] = useState(false);
  const [showChecklistSheet, setShowChecklistSheet] = useState(false);
  const [missingKeys, setMissingKeys] = useState<string[]>([]);

  // Foreground place arrival/left banner from place_events Realtime.
  const [placeEventBanner, setPlaceEventBanner] = useState<string | null>(null);
  const lastPlaceEventIdRef = useRef<number | null>(null);
  const placeEventTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { members, setMember, setMembers } = useLocationStore();
  const membersArray = Object.values(members).filter(Boolean);
  const markMapReady = useAuthStore((s) => s.markMapReady);

  // When first-run permission setup is blocking the map from mounting, the
  // map-load callbacks that call markMapReady() can never fire. Mark ready now
  // so BootSplash completes and reveals PermissionSetup underneath.
  useEffect(() => {
    if (!permissionSetupDone) markMapReady();
  }, [permissionSetupDone, markMapReady]);

  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [circleError, setCircleError] = useState<string | null>(null);
  const { status: connStatus, markReachable, markUnreachable } =
    useConnectionStore();
  const bannerOffset = connStatus === "offline" ? 48 : 0;

  const applyCircle = useCallback(
    (circle: any) => {
      setCircleNameState(circle.name);
      setCircleIcon(normalizeCircleIcon(circle.icon));
      setCircleInviteCodeState(circle.inviteCode ?? null);
      if (circle.callerRole) {
        setMyRole((circle.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
      }
      if (circle.members) {
        const seeded = circle.members
          .filter(Boolean)
          .map((m: any) => ({
            userId: m.userId,
            displayName: m.displayName || m.userId || "Unknown",
            lat: m.lastLat ?? 0,
            lng: m.lastLng ?? 0,
            batteryLevel: m.batteryLevel ?? null,
            isCharging: m.isCharging ?? false,
            lastSeenAt: m.lastSeenAt || new Date().toISOString(),
            status: m.status,
          }));
        circleMemberIdsRef.current = new Set(seeded.map((m: any) => m.userId));
        setMembers(seeded);
        const roleMap: Record<string, string> = {};
        for (const m of circle.members) {
          if (m && m.userId && m.role) roleMap[m.userId] = m.role;
        }
        setRoles(roleMap);
      }
    },
    [setMembers, setMyRole, setRoles]
  );

  // --- Map style (streets vs satellite) ---

  // --- My marker: skip it when our own member pin already marks us ---
  const showMyDot = location != null && !(myUserId && members[myUserId]);
  const myMarker = showMyDot && location ? (
    <Marker
      id="me"
      lngLat={[location.coords.longitude, location.coords.latitude]}
      anchor="center"
    >
      <View style={styles.meMarker}>
        <View style={styles.meDot} />
      </View>
    </Marker>
  ) : null;

  // --- Member markers (rich pins with status dot) ---
  // Members inside a 5+ cluster are rendered as one cluster pin instead.
  // Colliding pins (2-4) carry a fan offset so each is visible and its
  // own tap target; the selected pin renders last so it stays on top.
  const renderableMembers = membersArray.filter(
    (m: any) => m.lat != null && m.lat !== 0 && m.lng != null && m.lng !== 0
  );
  const visibleMembers = renderableMembers.filter(
    (m: any) => !pinLayout.clusteredUserIds[m.userId]
  );
  const orderedVisibleMembers = [
    ...visibleMembers.filter((m: any) => m.userId !== selectedMember),
    ...visibleMembers.filter((m: any) => m.userId === selectedMember),
  ];
  const memberMarkers = orderedVisibleMembers.map((member: any) => {
    const isSelected = selectedMember === member.userId;
    return (
      <MemberPin
        key={member.userId}
        userId={member.userId}
        lat={member.lat}
        lng={member.lng}
        initials={(member.displayName ?? member.userId ?? "?").charAt(0).toUpperCase()}
        displayName={member.displayName}
        batteryLevel={member.batteryLevel}
        isCharging={member.isCharging}
        lastSeenAt={member.lastSeenAt}
        status={member.status}
        isSelected={isSelected}
        offsetDp={pinLayout.offsets[member.userId]}
        onPress={() => {
          setSelectedMember(member.userId);
          setActivePanel("member");
        }}
      />
    );
  });
  const clusterMarkers = pinLayout.clusters.map((cluster) => (
    <MemberClusterPin
      key={`cluster-${cluster.id}`}
      id={`cluster-${cluster.id}`}
      lat={cluster.lat}
      lng={cluster.lng}
      count={cluster.memberIds.length}
      onPress={() => {
        setClusterSelection(cluster.id);
        setActivePanel("cluster-members");
      }}
    />
  ));

  // --- Selected member radius circle (GeoJSON layer) ---
  const selectedMemberData = membersArray.find(
    (m: any) => m.userId === selectedMember
  );

  // Callout anchor: when the selected member sits inside a cluster, the
  // pill attaches to the cluster pin; when fanned, it follows the offset.
  const selectedCluster = selectedMember
    ? pinLayout.clusters.find((c) => c.memberIds.includes(selectedMember))
    : undefined;
  const calloutLngLat: [number, number] | null = selectedCluster
    ? [selectedCluster.lng, selectedCluster.lat]
    : selectedMemberData
      ? [selectedMemberData.lng, selectedMemberData.lat]
      : null;
  const calloutPinOffset: PinOffset = selectedCluster
    ? { x: 0, y: 0 }
    : (selectedMember ? pinLayout.offsets[selectedMember] : undefined) ?? { x: 0, y: 0 };

  // --- Presence + address for the selected member (drives the callout and the
  //     place-radius circle shown on the map). ---
  const { presence } = useMemberPresence(selectedMember ?? null);
  const { address } = useReverseGeocode(
    selectedMemberData?.lat ?? null,
    selectedMemberData?.lng ?? null
  );

  const placeRadius = presence?.place?.radiusMeters ?? APP_CONFIG.defaultPlaceRadiusMeters;

  // --- Pin layout: fan colliding pins apart, cluster dense groups ---
  // Projects every member anchor, computes fan offsets / clusters, then
  // unprojects the displayed tips so leader stems can be drawn as a
  // GeoJSON layer. Runs when the camera settles, on resize, and (debounced)
  // when member coordinates change. A sequence counter drops stale results
  // so a slow projection can't overwrite a fresher layout. The previous
  // layout stays on screen until the new one is ready (no flicker).
  const recomputePinLayout = useCallback(async () => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    const seq = ++layoutSeqRef.current;
    try {
      const currentMembers = Object.values(useLocationStore.getState().members)
        .filter(Boolean)
        .filter((m: any) => m.lat != null && m.lat !== 0 && m.lng != null && m.lng !== 0);
      if (currentMembers.length < 2) {
        if (seq === layoutSeqRef.current) {
          setPinLayout({ offsets: {}, clusters: [], clusteredUserIds: {} });
          setLeaderLines(null);
        }
        return;
      }
      const projected = await Promise.all(
        currentMembers.map(async (m: any) => {
          const p = await map.project([m.lng, m.lat]);
          return { userId: m.userId, lng: m.lng, lat: m.lat, x: p[0], y: p[1] };
        })
      );
      if (seq !== layoutSeqRef.current) return;
      const layout = computePinLayout(projected, windowWidth);

      // Plain record (not a Map): `Map` here is the MapLibre component.
      const clusterByUserId: Record<string, PinCluster> = {};
      for (const cluster of layout.clusters) {
        for (const userId of cluster.memberIds) clusterByUserId[userId] = cluster;
      }

      const stemInputs: { userId: string; from: [number, number]; tip: [number, number] }[] = [];
      for (const pin of projected) {
        const offset = layout.offsets[pin.userId];
        const cluster = clusterByUserId[pin.userId];
        if (cluster) {
          stemInputs.push({
            userId: pin.userId,
            from: [pin.lng, pin.lat],
            tip: [cluster.x, cluster.y],
          });
        } else if (offset && (offset.x !== 0 || offset.y !== 0)) {
          stemInputs.push({
            userId: pin.userId,
            from: [pin.lng, pin.lat],
            tip: [pin.x + offset.x, pin.y + offset.y],
          });
        }
      }

      const [stems, clustersWithLngLat] = await Promise.all([
        Promise.all(
          stemInputs.map(async (stem) => {
            const to = await map.unproject(stem.tip as [number, number]);
            const line: LeaderLine = {
              userId: stem.userId,
              from: stem.from,
              to: [to[0], to[1]],
            };
            return line;
          })
        ),
        Promise.all(
          layout.clusters.map(async (cluster) => {
            const lngLat = await map.unproject([cluster.x, cluster.y] as [number, number]);
            return { ...cluster, lng: lngLat[0], lat: lngLat[1] };
          })
        ),
      ]);
      if (seq !== layoutSeqRef.current) return;

      setPinLayout({
        offsets: layout.offsets,
        clusters: clustersWithLngLat,
        clusteredUserIds: layout.clusteredUserIds,
      });
      setLeaderLines(stems.length > 0 ? buildLeaderLinesFeatureCollection(stems) : null);
    } catch {
      // Projection not ready yet; the next camera-settle recompute retries.
    }
  }, [mapReady, windowWidth]);

  useEffect(() => {
    if (!mapReady) return;
    // Defer so setState isn't called synchronously inside the effect body
    // (matches the foreground-resync pattern below).
    const t = setTimeout(() => void recomputePinLayout(), 0);
    return () => clearTimeout(t);
  }, [mapReady, windowWidth, recomputePinLayout]);

  const memberPosKey = useMemo(
    () =>
      Object.values(members)
        .filter(Boolean)
        .map((m: any) => `${m.userId}:${m.lat},${m.lng}`)
        .join("|"),
    [members]
  );
  useEffect(() => {
    if (!mapReady) return;
    const t = setTimeout(() => void recomputePinLayout(), 350);
    return () => clearTimeout(t);
  }, [memberPosKey, mapReady, recomputePinLayout]);

  const handleClusterMemberSelect = useCallback(
    (userId: string) => {
      setClusterSelection(null);
      setSelectedMember(userId);
      setActivePanel("member");
      const m = Object.values(useLocationStore.getState().members).find(
        (x: any) => x?.userId === userId
      ) as any;
      if (m) {
        cameraRef.current?.flyTo({ center: [m.lng, m.lat], zoom: 15, duration: 700 });
      }
    },
    []
  );

  // --- AppState lifecycle: background -> abort SSE, active -> reconnect ---
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      setAppState(nextAppState);
    });
    return () => subscription.remove();
  }, []);

  // Keep a ref mirroring `location` so the retry loop (defined outside init)
  // can read a current value without stale closures.
  useEffect(() => {
    hasLocationRef.current = !!location;
  }, [location]);

  // Mark mounted for the duration of this screen's lifecycle.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const recenter = useCallback(() => {
    if (!location) return;
    cameraRef.current?.jumpTo({
      center: [location.coords.longitude, location.coords.latitude],
      zoom: APP_CONFIG.defaultMapZoom,
    });
  }, [location]);

  const handleMemberFocus = (userId: string) => {
    const m = membersArray.find((x) => x.userId === userId);
    if (!m) return;
    setActivePanel(null);
    setSelectedMember(userId);
    cameraRef.current?.flyTo({ center: [m.lng, m.lat], zoom: 15, duration: 700 });
  };

  const handleLocatingPress = useCallback(() => {
    if (locatingStage === "gpsOff") {
      Linking.openSettings();
    } else if (locatingStage === "stalled") {
      void retryInitialLocation();
    }
  }, [locatingStage]);

  // Open system Settings so the user can grant location after denying it in
  // the rationale flow. Re-enabling restarts locating automatically via the
  // focus effect / watch logic above.
  const handleEnableLocation = useCallback(() => {
    Linking.openSettings();
  }, []);

  // --- Retry loop: keep trying a fresh GPS fix every 20 s (10 s timeout per
  //     attempt) until we get one or the screen unmounts. Self-heals when the
  //     emulator's mock provider is stale or GPS needs a warm-up. ---
  async function retryInitialLocation() {
    if (isRetryingRef.current || !mountedRef.current || hasLocationRef.current) return;
    isRetryingRef.current = true;

    while (mountedRef.current && !hasLocationRef.current) {
      try {
        const loc = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("location timeout")), 10000)
          ),
        ]);
        if (mountedRef.current && loc) {
          setLocation(loc);
          hasLocationRef.current = true;
          break;
        }
      } catch {
        // Ignore individual failures , the loop keeps retrying.
      }

      if (mountedRef.current && !hasLocationRef.current) {
        await new Promise<void>((resolve) => setTimeout(() => resolve(), 20000));
      }
    }

    isRetryingRef.current = false;
  }

  // --- Initialize: load Supabase user, load circle, start tracking, sync push token ---
  useEffect(() => {
    let mounted = true;

    async function init() {
      const userId = await getCurrentUserId();
      if (!userId) {
        if (mounted) setCircleError("Please sign in again.");
        return;
      }
      if (mounted) setMyUserId(userId);

      // Load saved circleId, otherwise fall back to the user's first circle.
      let savedCircleId = await getCircleId();
      if (!savedCircleId) {
        try {
          const mine = await getMyCircles();
          if (mine.length > 0) {
            savedCircleId = mine[0].id;
            await setCircleId(savedCircleId);
          }
        } catch {
          // Non-fatal: user can create/join from onboarding if signed out of a circle.
        }
      }
      if (savedCircleId && mounted) {
        setCircleIdState(savedCircleId);
        try {
          const circle = await apiGetCircle(savedCircleId);
          if (circle && mounted) {
            setCircleError(null);
            applyCircle(circle);
          }
        } catch (err) {
          setCircleError(
            err instanceof Error ? err.message : "Failed to load circle."
          );
        }
      }

      // Foreground location permission is handled by the permission setup
      // flow (PermissionSetup) shown on first launch, and by the reminder
      // banner thereafter. Location watching starts below once permission is
      // known to be granted.

      // Background permission status is read here; the rationale flow lives
      // in PermissionSetup (first launch) and the reminder banner/checklist
      // thereafter. Start background sharing if already granted.
      void (async () => {
        try {
          const paused = await getSharingPaused().catch(() => false);
          if (mounted) setSharingPaused(paused);

          const bg = await Location.getBackgroundPermissionsAsync();
          if (mounted) {
            setBgPermissionMissing(bg.status !== "granted");
          }
          if (!paused && bg.status === "granted") {
            await startBackgroundSharing();
          }
        } catch (e) {
          console.warn("Background location unavailable:", e);
        }
      })();

      // Foreground location is required to watch the user's position and
      // center the map. Check before starting the watch so a denied status
      // shows as a clear enable-location prompt instead of an unhandled
      // rejection that aborts the rest of init (map warmup, reminder banner).
      let foregroundPermitted = true;
      try {
        const fg = await Location.getForegroundPermissionsAsync();
        foregroundPermitted = fg.status === "granted";
        if (!mounted) return;
      } catch {
        foregroundPermitted = false;
      }
      setPermissionDenied(!foregroundPermitted);

      if (foregroundPermitted) {
        // Live location updates , registered first so we never miss updates
        // even if the one-shot fix below fails (common on emulators/cold GPS).
        try {
          const sub = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              distanceInterval: WATCH_DISTANCE_INTERVAL,
              timeInterval: WATCH_TIME_INTERVAL,
            },
            (next) => {
              if (mounted && next) {
                setLocation(next);
                hasLocationRef.current = true;
              }
            }
          );
          watchRef.current = sub;
        } catch {
          // Non-fatal; last-known fix / retry loop still run below.
        }

        // Initial fix , best-effort, never blocks live updates.
        // 1. Last-known fix (up to 24 h old) for an instant map center.
        // 2. Provider status check so the chip can say "GPS is off" vs "waiting".
        // 3. Retry loop: keep trying a fresh fix every 20 s (10 s timeout per
        //    attempt) until we get one or the screen unmounts. Self-heals when
        //    the emulator's mock provider is stale or GPS needs a warm-up.

        // Provider status (fires once; non-fatal if it fails).
        try {
          setProviderStatus(await Location.getProviderStatusAsync());
        } catch {
          // Non-fatal , chip falls back to generic wording.
        }

        try {
          const last = await Location.getLastKnownPositionAsync({
            maxAge: 24 * 60 * 60 * 1000,
            requiredAccuracy: 100,
          });
          if (mounted && last) {
            setLocation(last);
          }
        } catch {
          // Ignore , retry loop below is the fallback.
        }

        if (!location && mounted) {
          void retryInitialLocation();
        }
      }

      // Flush offline queue (non-fatal so a sync failure never blocks boot).
      await flushOfflineQueue(userId).catch(() => undefined);

      // Realtime is owned entirely by the appState effect below , subscribed
      // only while foregrounded, removed in background.
    }

    init().catch((e) => console.warn("Map init failed:", e instanceof Error ? e.message : e));

    return () => {
      mounted = false;
      watchRef.current?.remove();
    };
  }, [setMember, setMembers]);

  // --- Center camera on first GPS fix after map loads ---
  useEffect(() => {
    if (!mapReady || centeredOnce.current || !location) return;
    cameraRef.current?.jumpTo({
      center: [location.coords.longitude, location.coords.latitude],
      zoom: APP_CONFIG.defaultMapZoom,
    });
    centeredOnce.current = true;
  }, [mapReady, location]);

  // --- Fly camera to the selected member when selection changes ---
  // Reads refs here (outside render), never during render. `membersArray` is
  // read from the render that changed `selectedMember`, so it's current.
  useEffect(() => {
    if (!selectedMember || !cameraRef.current) return;
    const m = membersArray.find((x: any) => x.userId === selectedMember);
    if (!m) return;
    cameraRef.current.flyTo({ center: [m.lng, m.lat], zoom: 15, duration: 700 });
  }, [selectedMember]);

  // --- "Getting your location…" chip immediately, escalate after 20 s ---
  useEffect(() => {
    const update = () => {
      if (permissionDenied) {
        setLocatingStage(null);
        return;
      }
      if (location) {
        setLocatingStage(null);
        return;
      }
      // No location yet , decide message from provider status.
      const gpsOn = providerStatus?.gpsAvailable ?? providerStatus?.locationServicesEnabled ?? true;
      if (!gpsOn) {
        setLocatingStage("gpsOff");
        return;
      }
      // Immediate feedback so the user knows we're trying to get a fix.
      setLocatingStage("initial");
    };
    update();

    const t = setTimeout(() => {
      if (!location) setLocatingStage("stalled");
    }, 20000);
    return () => clearTimeout(t);
  }, [location, permissionDenied, providerStatus]);

  const reloadCircle = useCallback(async () => {
    if (!circleId || !myUserId) return;
    setCircleError(null);
    try {
      const circle = await apiGetCircle(circleId);
      if (circle) {
        setCircleInviteCodeState(circle.inviteCode ?? null);
        applyCircle(circle);
      }
    } catch (err) {
      setCircleError(
        err instanceof Error ? err.message : "Failed to reload circle."
      );
    }
  }, [circleId, myUserId, applyCircle]);

  // --- Resync circle snapshot when app comes to foreground ---
  // Realtime only delivers events after it connects. On foreground we
  // refetch the server snapshot so any updates missed while backgrounded
  // are shown immediately.
  useEffect(() => {
    if (appState !== "active" || !circleId || !myUserId) return;
    // Defer so setState isn't called synchronously inside the effect body.
    setTimeout(() => void reloadCircle(), 0);
  }, [appState, circleId, myUserId, reloadCircle]);

  const handleResumeSharing = useCallback(async () => {
    await applySharingPaused(false, myUserId).catch(() => undefined);
    setSharingPaused(false);
    const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
    if (bg?.status === "granted") {
      setBgPermissionMissing(false);
    } else {
      setBgPermissionMissing(true);
    }
  }, [myUserId]);

  // Refresh pause/permission state whenever the map regains focus
  // (e.g. returning from Circle Settings or system Settings).
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const paused = await getSharingPaused().catch(() => false);
        if (!cancelled) setSharingPaused(paused);
        const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
        if (!cancelled && bg) {
          setBgPermissionMissing(bg.status !== "granted");
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [])
  );

  // --- Refresh permissions on focus and update reminder state ---
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const store = usePermissionStore.getState();
        await store.refresh();
        const state = store.state;
        if (cancelled || !state) return;

        // If first-run setup hasn't been shown, let PermissionSetup handle it.
        if (!store.setupDone) return;

        // Build list of missing permission keys for the reminder.
        const missing: string[] = [];
        if (state.locationForeground !== "granted")
          missing.push("locationForeground");
        if (state.locationServicesEnabled === false)
          missing.push("locationForeground");
        if (
          state.locationForeground === "granted" &&
          state.locationBackground !== "granted"
        )
          missing.push("locationBackground");
        if (state.notifications !== "granted") missing.push("notifications");
        if (state.batteryOptimization === "not-exempt")
          missing.push("batteryOptimization");

        const uniqueMissing = [...new Set(missing)];
        setMissingKeys(uniqueMissing);
        setShowReminderBanner(uniqueMissing.length > 0);

        // Post/cancel the sticky Android notification.
        if (Platform.OS === "android") {
          if (uniqueMissing.length > 0) {
            await import("@/features/permissions/services/permissions").then(
              (m) =>
                m.postPermissionReminderNotification(uniqueMissing.length)
            );
          } else {
            await import("@/features/permissions/services/permissions").then(
              (m) => m.cancelPermissionReminderNotification()
            );
          }
        }
        const activeId = await getCircleId().catch(() => null);
        if (!cancelled && activeId) {
          const latest = await apiGetCircle(activeId).catch(() => null);
          if (!cancelled && latest) {
            setCircleIdState(latest.id);
            applyCircle(latest);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [applyCircle])
  );

  // --- Supabase Realtime while foregrounded ---
  // Live pins come from Postgres Changes on live_locations (RLS limits rows
  // to own + same-circle users). SOS uses a temporary broadcast channel on
  // the same circle topic until push notifications are wired.
  useEffect(() => {
    if (appState !== "active" || !circleId || !myUserId) return;

    let cancelled = false;

    const liveChannel = supabase.channel(`live-locations:${circleId}:${myUserId}`);
    liveChannel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_locations" },
        (payload: any) => {
          const row = payload?.new;
          if (!row?.user_id) return;
          if (!circleMemberIdsRef.current.has(row.user_id)) return;
          const existing = useLocationStore.getState().members[row.user_id];
          setMember({
            userId: row.user_id,
            displayName: existing?.displayName ?? row.display_name ?? row.user_id,
            lat: Number(row.lat),
            lng: Number(row.lng),
            batteryLevel: row.battery_level ?? null,
            isCharging: row.is_charging ?? false,
            lastSeenAt: row.updated_at ?? row.recorded_at ?? new Date().toISOString(),
            placeId: existing?.placeId ?? null,
            placeName: existing?.placeName ?? null,
            distanceMeters: existing?.distanceMeters ?? null,
            status: existing?.status,
          });
        }
      )
      .subscribe((status) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") {
          markReachable();
          void reloadCircle();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          markUnreachable(new Error("Realtime connection failed"));
        }
      });

    const sosChannel = supabase.channel(`circle:${circleId}`);
    sosChannel
      .on("broadcast", { event: "sos" }, ({ payload }: any) => {
        if (!payload?.userId || payload.userId === myUserId) return;
        const now = Date.now();
        if (
          lastSosRef.current &&
          lastSosRef.current.userId === payload.userId &&
          now - lastSosRef.current.receivedAt < 60_000
        ) {
          return;
        }
        lastSosRef.current = { userId: payload.userId, receivedAt: now };
        setSosAlert({
          userId: payload.userId,
          displayName: payload.displayName ?? null,
          lat: typeof payload.lat === "number" ? payload.lat : 0,
          lng: typeof payload.lng === "number" ? payload.lng : 0,
          receivedAt: now,
        });
      })
      .subscribe();

    // Place arrival/left events (written by the server geofence engine).
    // Errors here are non-fatal: live locations still work without the table.
    const eventsChannel = supabase.channel(`place-events:${circleId}:${myUserId}`);
    eventsChannel
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "place_events" },
        (payload: any) => {
          const row = payload?.new;
          if (!row?.id || row.circle_id !== circleId) return;
          if (!row.user_id || row.user_id === myUserId) return;
          if (!circleMemberIdsRef.current.has(row.user_id)) return;
          if (lastPlaceEventIdRef.current === row.id) return;
          lastPlaceEventIdRef.current = row.id;

          const member = useLocationStore.getState().members[row.user_id];
          const name = member?.displayName ?? "Someone";
          const verb = row.event_type === "arrived" ? "arrived at" : "left";
          setPlaceEventBanner(`${name} ${verb} ${row.place_name ?? "a place"}`);

          if (placeEventTimerRef.current) clearTimeout(placeEventTimerRef.current);
          placeEventTimerRef.current = setTimeout(() => setPlaceEventBanner(null), 6000);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(liveChannel);
      void supabase.removeChannel(sosChannel);
      void supabase.removeChannel(eventsChannel);
      if (placeEventTimerRef.current) clearTimeout(placeEventTimerRef.current);
    };
  }, [
    appState,
    circleId,
    myUserId,
    setMember,
    reloadCircle,
    markReachable,
    markUnreachable,
  ]);

  // --- Circle switcher: save, reseed members, resubscribe Realtime ---
  const handleCircleChange = useCallback(
    async (id: string, name: string) => {
      setActivePanel(null);
      setCircleIdState(id);
      setCircleNameState(name);
      await setCircleId(id);
      try {
        setCircleError(null);
        const circle = await apiGetCircle(id);
        if (circle) {
          setCircleInviteCodeState(circle.inviteCode ?? null);
          applyCircle(circle);
        }
      } catch (err) {
        // Keep the previous members visible on failure , never blank the map.
        setCircleError(
          err instanceof Error ? err.message : "Failed to switch circle."
        );
      }
    },
    [applyCircle]
  );

  const sendCurrentLocation = useCallback(async () => {
    const userId = myUserId ?? (await getCurrentUserId());
    if (!userId || !location) return;

    // Paused sharing: keep showing my own dot, but send nothing.
    if (await getSharingPaused().catch(() => false)) return;

    let batteryLevel: number | null = null;
    let isCharging = false;
    try {
      const level = await Battery.getBatteryLevelAsync();
      const state = await Battery.getBatteryStateAsync();
      batteryLevel = Math.round(level * 100);
      isCharging =
        state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
    } catch {
      // Battery is optional; still send the location point.
    }

    const point = {
      lat: location.coords.latitude,
      lng: location.coords.longitude,
      batteryLevel,
      isCharging,
      accuracy: location.coords.accuracy ?? null,
      speed: location.coords.speed ?? null,
      recordedAt: new Date(location.timestamp ?? Date.now()).toISOString(),
    };

    try {
      const lastSent = await getLastSentLocation().catch(() => null);
      if (
        lastSent?.lat != null &&
        lastSent?.lng != null &&
        lastSent.sentAt != null &&
        Date.now() - lastSent.sentAt < 60_000 &&
        haversineMeters(point.lat, point.lng, lastSent.lat, lastSent.lng) <= 3
      ) {
        return;
      }

      await sendLocationsBatch([point]);
      await setLastSentLocation(point.lat, point.lng, Date.now()).catch(() => undefined);
    } catch {
      try {
        const currentCount = await getOfflineQueueCount();
        if (MAX_QUEUE_SIZE - currentCount > 0) {
          await enqueueOfflinePoints(userId, JSON.stringify([point]));
        }
      } catch (e) {
        console.warn("Offline queue unavailable:", e instanceof Error ? e.message : e);
      }
    }
  }, [location, myUserId]);

  useEffect(() => {
    if (!location) return;
    void sendCurrentLocation();
  }, [location, sendCurrentLocation]);

  const handleSOS = useCallback(async () => {
    if (!circleId || !location) return;
    setActivePanel("sos");
  }, [circleId, location]);

  const handleViewSosOnMap = useCallback(
    (alert: { userId: string; lat: number; lng: number }) => {
      if (alert.lat != null && alert.lng != null) {
        cameraRef.current?.flyTo({
          center: [alert.lng, alert.lat],
          zoom: 16,
          duration: 800,
        });
        // Only open the member sheet if we already know this member; the
        // matching Realtime update will populate the pin shortly.
        const m = Object.values(members)
          .filter(Boolean)
          .find((x) => x.userId === alert.userId);
        if (m) {
          setSelectedMember(alert.userId);
          setActivePanel("member");
        }
      }
    },
    [members],
  );

  // Permission setup overlay: shown on first launch before the map is usable.
  if (!permissionSetupDone) {
    return (
      <View style={{ flex: 1, backgroundColor: "#240047" }}>
        <StatusBar style="dark" />
        <PermissionSetup
          visible={true}
          onFinish={() => {
            // After setup completes, refresh permissions and decide on reminder.
            void (async () => {
              const store = usePermissionStore.getState();
              await store.refresh();
              const state = store.state;
              if (!state) return;
              const missing: string[] = [];
              if (state.locationForeground !== "granted")
                missing.push("locationForeground");
              if (
                state.locationForeground === "granted" &&
                state.locationBackground !== "granted"
              )
                missing.push("locationBackground");
              if (state.notifications !== "granted")
                missing.push("notifications");
              if (state.batteryOptimization === "not-exempt")
                missing.push("batteryOptimization");
              setMissingKeys([...new Set(missing)]);
              setShowReminderBanner(missing.length > 0);
            })();
          }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />

      {/* Map wrapped in blur target so GlassSurface overlays can blur the map on Android 12+ */}
      <GlassBlurTarget style={styles.mapFill} background={
        <Map
          ref={mapRef}
          style={styles.map}
          mapStyle={satellite ? (MAP_STYLE_SATELLITE as unknown as StyleSpecification) : MAP_STYLE_STREETS}
          logo={false}
          attribution
          androidView="texture"
          onDidFinishLoadingMap={() => {
            setMapReady(true);
            markMapReady();
            console.log("Map style loaded");
          }}
          onDidFailLoadingMap={(e) => {
            console.warn("Map style failed:", e.nativeEvent);
            markMapReady();
          }}
          onRegionIsChanging={() => setCameraKey((k) => k + 1)}
          onRegionDidChange={() => void recomputePinLayout()}
        >
          <Camera
            ref={cameraRef}
            initialViewState={{ center: [0, 0], zoom: 1 }}
          />
          {myMarker}
          {memberMarkers}
          {clusterMarkers}
          {leaderLines && (
            <GeoJSONSource id="pin-leader-lines" data={leaderLines}>
              <Layer
                type="line"
                id="pin-leader-lines-line"
                source="pin-leader-lines"
                paint={{
                  "line-color": "#240047",
                  "line-width": 2,
                  "line-opacity": 0.55,
                }}
              />
              <Layer
                type="circle"
                id="pin-leader-lines-dot"
                source="pin-leader-lines"
                paint={{
                  "circle-radius": 3.5,
                  "circle-color": "#240047",
                  "circle-stroke-color": "#FFFFFF",
                  "circle-stroke-width": 1.5,
                }}
              />
            </GeoJSONSource>
          )}
          {selectedMemberData && selectedMember && (
            <GeoJSONSource
              id="member-circle"
              data={circlePolygon(selectedMemberData.lat, selectedMemberData.lng, placeRadius)}
            >
              <Layer
                type="fill"
                id="member-circle-fill"
                source="member-circle"
                paint={{
                  "fill-color": GLASS_PURPLE,
                  "fill-opacity": 0.18,
                }}
              />
              <Layer
                type="line"
                id="member-circle-line"
                source="member-circle"
                paint={{
                  "line-color": GLASS_PURPLE,
                  "line-width": 2,
                  "line-opacity": 0.6,
                }}
              />
            </GeoJSONSource>
          )}
        </Map>
      }>

        {/* Header: circle menu (left) + mail / chat (right) */}
        <View style={[styles.header, { top: insets.top + 8 + bannerOffset }]}>
          <CircleMenu
            open={activePanel === "circle-menu"}
            onOpenChange={(open) => setActivePanel(open ? "circle-menu" : null)}
            circleId={circleId}
            circleName={circleName}
            circleIcon={circleIcon}
            inviteCode={circleInviteCode}
            memberCount={membersArray.length}
            onCircleChange={handleCircleChange}
            onSettings={() => router.push("/circle-settings")}
            onJoinCircle={() => router.push("/join-circle")}
          />
          <View style={styles.headerRight}>
            <GlassIconButton
              icon="time-outline"
              accessibilityLabel="Activity"
              onPress={() => setActivePanel("activity")}
              tint={GLASS_INK}
            />
            <GlassIconButton
              icon="people-outline"
              accessibilityLabel="Circle members"
              onPress={() => setActivePanel("members")}
              tint={GLASS_INK}
            />
          </View>
        </View>

        {/* Place arrival/left banner (foreground only; background via FCM later) */}
        {placeEventBanner && (
          <View style={[styles.placeEventWrap, { top: insets.top + 64 }]}>
            <GlassPill>
              <Text style={styles.placeEventText}>{placeEventBanner}</Text>
            </GlassPill>
          </View>
        )}

        {/* Right stack: locate / layers / plus */}
        <View style={[styles.rightStack, { top: insets.top + 64 + bannerOffset }]}>
          <GlassIconButton
            icon="locate-outline"
            accessibilityLabel="Recenter map"
            onPress={recenter}
            tint={GLASS_INK_ON_PURPLE}
            wash="purple"
          />
          <GlassIconButton
            icon="layers-outline"
            accessibilityLabel={satellite ? "Show streets" : "Show satellite"}
            accessibilityState={{ selected: satellite }}
            onPress={() => setSatellite(!satellite)}
            tint={GLASS_INK}
          />
          <GlassIconButton
            icon="add-outline"
            accessibilityLabel="Add place"
            onPress={() => router.push("/places")}
            tint={GLASS_INK_ON_PURPLE}
            wash="purple"
          />
        </View>

        {/* Bottom-left: locating feedback */}
        {!location && !permissionDenied && (
          <GlassPill
            onPress={handleLocatingPress}
            style={[styles.locatingPill, { bottom: insets.bottom + 85 }]}
          >
            {locatingStage !== "gpsOff" && (
              <ActivityIndicator size="small" color={GLASS_INK} style={{ marginRight: 2 }} />
            )}
            <Text style={styles.locatingText}>
              {locatingStage === "gpsOff"
                ? "GPS is off , tap to open settings."
                : locatingStage === "stalled"
                  ? "Still locating… check that GPS is on. Tap to retry."
                  : "Getting your location…"}
            </Text>
          </GlassPill>
        )}
        {/* Bottom-left: location-permission-off prompt */}
        {!location && permissionDenied && (
          <GlassPill
            onPress={handleEnableLocation}
            style={[styles.locatingPill, { bottom: insets.bottom + 85 }]}
          >
            <Text style={styles.locatingText}>
              Location permission off · Enable
            </Text>
          </GlassPill>
        )}
        {/* Paused sharing chip , tap to resume */}
        {sharingPaused && (
          <GlassPill
            onPress={() => void handleResumeSharing()}
            style={[styles.sharingChip, { bottom: insets.bottom + 150 }]}
          >
            <Text style={styles.locatingText}>Sharing paused · Resume</Text>
          </GlassPill>
        )}

        {/* Background permission off chip , tap to re-open the permission checklist */}
        {bgPermissionMissing && !sharingPaused && (
          <GlassPill
            onPress={() => setShowChecklistSheet(true)}
            style={[styles.sharingChip, { bottom: insets.bottom + 95 }]}
          >
            <Text style={styles.locatingText}>Background sharing off</Text>
          </GlassPill>
        )}

        <GlassPill
          onPress={handleSOS}
          disabled={!circleId || !location}
          style={[styles.sosPill, { bottom: insets.bottom + 20 }]}
        >
          <Text style={styles.sosText}>
            {!location ? "Locating…" : !circleId ? "Set Up SOS" : "SOS"}
          </Text>
        </GlassPill>

        {/* Member callout overlay: absolute positioned by pixel projection */}
        {selectedMemberData && selectedMember && mapReady && calloutLngLat && (
          <MemberCallout
            mapRef={mapRef}
            lng={calloutLngLat[0]}
            lat={calloutLngLat[1]}
            cameraKey={cameraKey}
            presence={presence}
            member={selectedMemberData}
            pinOffsetDp={calloutPinOffset}
            onPress={() => {
              setSelectedMember(null);
              setActivePanel(null);
            }}
          />
        )}

        {/* Member bottom sheet: name, place status, dwell/since, actions */}
        <GlassSheet
          visible={activePanel === "member"}
          onClose={() => setActivePanel(null)}
        >
          <MemberSheet
            member={selectedMemberData ?? null}
            presence={presence ?? null}
            address={address}
            onClose={() => setActivePanel(null)}
            onMemberFocus={handleMemberFocus}
            onHistory={() => {
              if (selectedMember) router.push(`/member/${selectedMember}`);
            }}
          />
        </GlassSheet>

        {/* Cluster picker: members collapsed into a tapped cluster pin */}
        <GlassSheet
          visible={activePanel === "cluster-members"}
          onClose={() => {
            setActivePanel(null);
            setClusterSelection(null);
          }}
        >
          <ClusterMembersSheet
            members={(pinLayout.clusters.find((c) => c.id === clusterSelection)?.memberIds ?? []).map(
              (userId) => members[userId]
            ).filter(Boolean) as any}
            onClose={() => {
              setActivePanel(null);
              setClusterSelection(null);
            }}
            onSelect={handleClusterMemberSelect}
          />
        </GlassSheet>

        {/* Sheets: only one panel visible at a time; opening a panel closes CircleMenu */}
        <GlassSheet
          visible={activePanel === "members"}
          onClose={() => setActivePanel(null)}
        >
          <MembersSheet
            onClose={() => setActivePanel(null)}
            onMemberFocus={handleMemberFocus}
            circleId={circleId}
            myRole={myRole}
            myUserId={myUserId}
            roles={roles}
            myLat={location?.coords.latitude ?? null}
            myLng={location?.coords.longitude ?? null}
            selectedUserId={selectedMember}
          />
        </GlassSheet>
        <GlassSheet
          visible={activePanel === "activity"}
          onClose={() => setActivePanel(null)}
        >
          <ActivitySheet onClose={() => setActivePanel(null)} />
        </GlassSheet>
        <GlassSheet
          visible={activePanel === "sos"}
          onClose={() => setActivePanel(null)}
        >
          <SosSheet
            onClose={() => setActivePanel(null)}
            lat={location?.coords.latitude ?? 0}
            lng={location?.coords.longitude ?? 0}
            memberCount={membersArray.filter((m) => m.userId !== myUserId).length}
          />
        </GlassSheet>

        {/* Incoming SOS alert , full attention, above every sheet. */}
        <SosAlertDialog
          visible={!!sosAlert}
          alert={sosAlert}
          myUserId={myUserId}
          myLat={location?.coords.latitude ?? null}
          myLng={location?.coords.longitude ?? null}
          onDismiss={() => setSosAlert(null)}
          onViewOnMap={handleViewSosOnMap}
        />

        {/* Circle load failure , honest error with a Retry that re-seeds members. */}
        {circleError && (
          <ErrorNotice
            title="Couldn't load your circle"
            message={circleError}
            onRetry={reloadCircle}
          />
        )}

        {/* Reminder banner: shown when a critical permission is off. */}
        {showReminderBanner && (
          <PermissionReminderBanner
            missingCount={missingKeys.length}
            reasons={buildReasons(missingKeys)}
            onPress={() => {
              setShowChecklistSheet(true);
            }}
            onDismiss={() => setShowReminderBanner(false)}
          />
        )}

        {/* Checklist sheet: individual Allow / Open settings per permission. */}
        <PermissionChecklistSheet
          visible={showChecklistSheet}
          onClose={() => setShowChecklistSheet(false)}
          missingKeys={missingKeys}
          onAllGranted={() => {
            setShowChecklistSheet(false);
            setShowReminderBanner(false);
          }}
        />
      </GlassBlurTarget>

      {/* Status bar stays on top of everything */}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  mapFill: {
    ...StyleSheet.absoluteFill,
  },
  map: {
    ...StyleSheet.absoluteFill,
  },
  header: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerRight: {
    flexDirection: "row",
    gap: 8,
  },
  rightStack: {
    position: "absolute",
    right: 16,
    gap: 10,
  },
  placeEventWrap: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
  },
  placeEventText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  sharingChip: {
    position: "absolute",
    right: 16,
  },
  sosPill: {
    position: "absolute",
    left: 16,
  },
  sosText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
  },
  locatingPill: {
    position: "absolute",
    left: 16,
    gap: 8,
  },
  locatingText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
  },
  meMarker: {
    alignItems: "center",
    justifyContent: "center",
  },
  meDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#007AFF",
    borderWidth: 2,
    borderColor: "#fff",
  },
  permissionContainer: {
    flex: 1,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  permissionCard: {
    width: "100%",
    maxWidth: 300,
    overflow: "hidden",
  },
  permissionTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: GLASS_INK,
    marginBottom: 8,
    textAlign: "center",
  },
  permissionText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 20,
  },
  openSettingsText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 14,
  },
});
