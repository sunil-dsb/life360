import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as Location from "expo-location";
import * as Battery from "expo-battery";
import * as Notifications from "expo-notifications";
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  Linking,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { Map, Camera, Marker, GeoJSONSource, Layer, type MapRef } from "@maplibre/maplibre-react-native";
import { fetchSSE } from "@dawidzawada/expo-sse";
import React, { useCallback, useEffect, useRef, useState } from "react";

import {
  GlassBlurTarget,
  GlassIconButton,
  GlassPill,
  GlassSheet,
  SolidSurface,
  GlassButton,
} from "@/shared/components";
import {
  GLASS_PURPLE,
  GLASS_INK,
  GLASS_INK_ON_PURPLE,
  GLASS_INK_MUTED,
} from "@/shared/theme/glass";
import { MAP_STYLE_SATELLITE, MAP_STYLE_STREETS } from "@/lib/mapStyles";
import { APP_CONFIG } from "@/lib/config";
import {
  syncPushToken,
  sendLocationsBatch,
  getCircle as apiGetCircle,
} from "@/shared/services/api";
import { useLocationStore } from "@/features/locations/store/locationStore";
import {
  getDeviceId,
  getCircleId,
  setCircleId,
  getLocationConfigVersion,
  setLocationConfigVersion,
  enqueueOfflinePoints,
  getOfflineQueue,
  removeOfflineQueueItem,
  getOfflineQueueCount,
} from "@/lib/db";
import {
  CircleMenu,
  MembersSheet,
  ActivitySheet,
  SosSheet,
  SosAlertDialog,
  MemberPin,
  MemberCallout,
  MemberSheet,
} from "@/features/locations/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useConnectionStore } from "@/shared/store/connectionStore";
import { useMemberPresence } from "@/features/locations/hooks/useMemberPresence";
import { useReverseGeocode } from "@/features/locations/hooks/useReverseGeocode";
import { circlePolygon } from "@/features/locations/utils/geo";

const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const MAX_QUEUE_SIZE = 200;
const WATCH_DISTANCE_INTERVAL = 0; // meters — time-based, live feel
const WATCH_TIME_INTERVAL = 3000; // ms — 3s sampling
const LOCATION_CONFIG_VERSION = 2; // bumped so the running task re-registers

const flushOfflineQueue = async (deviceId: string) => {
  try {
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
        // Skip malformed entries — drop them so they can't block the queue.
        await removeOfflineQueueItem(q.id);
      }
    }

    if (batch.length > 0) {
      // Only remove successfully-sent rows; on failure everything stays queued.
      await sendLocationsBatch(deviceId, batch);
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
  const [circleInviteCode, setCircleInviteCodeState] = useState<string | null>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [appState, setAppState] = useState<AppStateStatus>("active");
  const [mapReady, setMapReady] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [locatingStage, setLocatingStage] = useState<"initial" | "stalled" | "gpsOff" | null>(null);
  const [providerStatus, setProviderStatus] = useState<Location.LocationProviderStatus | null>(null);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const hasLocationRef = useRef(!!location);
  const isRetryingRef = useRef(false);
  const [satellite, setSatellite] = useState(false);
  const [activePanel, setActivePanel] = useState<"members" | "activity" | "sos" | "circle-menu" | "member" | null>(null);
  const insets = useSafeAreaInsets();
  const [cameraKey, setCameraKey] = useState(0);

  // Incoming SOS alert shown to circle members (never the sender).
  const [sosAlert, setSosAlert] = useState<{
    deviceId: string;
    displayName: string | null;
    lat: number;
    lng: number;
    receivedAt: number;
  } | null>(null);
  const lastSosRef = useRef<{ deviceId: string; receivedAt: number } | null>(null);

  const { members, setMember, setMembers, removeMember: removeMemberStore } = useLocationStore();
  const membersArray = Object.values(members).filter(Boolean);
  const markMapReady = useAuthStore((s) => s.markMapReady);

  const [myDeviceId, setMyDeviceId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [circleError, setCircleError] = useState<string | null>(null);
  const { status: connStatus, markReachable, markUnreachable } =
    useConnectionStore();
  const bannerOffset = connStatus === "offline" ? 48 : 0;

  const applyCircle = useCallback(
    (circle: any) => {
      setCircleNameState(circle.name);
      setCircleInviteCodeState(circle.inviteCode ?? null);
      if (circle.callerRole) {
        setMyRole((circle.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
      }
      if (circle.members) {
        const seeded = circle.members
          .filter(Boolean)
          .map((m: any) => ({
            deviceId: m.deviceId,
            displayName: m.displayName || m.deviceId || "Unknown",
            lat: m.lastLat ?? 0,
            lng: m.lastLng ?? 0,
            batteryLevel: m.batteryLevel ?? null,
            isCharging: m.isCharging ?? false,
            lastSeenAt: m.lastSeenAt || new Date().toISOString(),
            status: m.status,
          }));
        setMembers(seeded);
        const roleMap: Record<string, string> = {};
        for (const m of circle.members) {
          if (m && m.deviceId && m.role) roleMap[m.deviceId] = m.role;
        }
        setRoles(roleMap);
      }
    },
    [setMembers, setMyRole, setRoles]
  );

  // --- Map style (streets vs satellite) ---

  // --- My marker: skip it when our own member pin already marks us ---
  const showMyDot = location != null && !(myDeviceId && members[myDeviceId]);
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
  const renderableMembers = membersArray.filter(
    (m: any) => m.lat != null && m.lat !== 0 && m.lng != null && m.lng !== 0
  );
  const memberMarkers = renderableMembers.map((member: any) => {
    const isSelected = selectedMember === member.deviceId;
    return (
      <MemberPin
        key={member.deviceId}
        deviceId={member.deviceId}
        lat={member.lat}
        lng={member.lng}
        initials={(member.displayName ?? member.deviceId ?? "?").charAt(0).toUpperCase()}
        displayName={member.displayName}
        batteryLevel={member.batteryLevel}
        isCharging={member.isCharging}
        lastSeenAt={member.lastSeenAt}
        status={member.status}
        isSelected={isSelected}
        onPress={() => {
          setSelectedMember(member.deviceId);
          setActivePanel("member");
        }}
      />
    );
  });

  // --- Selected member radius circle (GeoJSON layer) ---
  const selectedMemberData = membersArray.find(
    (m: any) => m.deviceId === selectedMember
  );

  // --- Presence + address for the selected member (drives the callout and the
  //     place-radius circle shown on the map). ---
  const { presence } = useMemberPresence(selectedMember ?? null);
  const { address } = useReverseGeocode(
    selectedMemberData?.lat ?? null,
    selectedMemberData?.lng ?? null
  );

  const placeRadius = presence?.place?.radiusMeters ?? APP_CONFIG.defaultPlaceRadiusMeters;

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

  const handleMemberFocus = (deviceId: string) => {
    const m = membersArray.find((x) => x.deviceId === deviceId);
    if (!m) return;
    setActivePanel(null);
    setSelectedMember(deviceId);
    cameraRef.current?.flyTo({ center: [m.lng, m.lat], zoom: 15, duration: 700 });
  };

  const handleLocatingPress = useCallback(() => {
    if (locatingStage === "gpsOff") {
      Linking.openSettings();
    } else if (locatingStage === "stalled") {
      void retryInitialLocation();
    }
  }, [locatingStage]);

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
        // Ignore individual failures — the loop keeps retrying.
      }

      if (mountedRef.current && !hasLocationRef.current) {
        await new Promise<void>((resolve) => setTimeout(() => resolve(), 20000));
      }
    }

    isRetryingRef.current = false;
  }

  // --- Initialize: load circleId, load circle data, start tracking, sync push token, connect SSE ---
  useEffect(() => {
    let mounted = true;

    async function init() {
      const deviceId = await getDeviceId();
      if (!deviceId) return;
      setMyDeviceId(deviceId);

      // Load saved circleId
      const savedCircleId = await getCircleId();
      if (savedCircleId && mounted) {
        setCircleIdState(savedCircleId);
        try {
          const circle = await apiGetCircle(savedCircleId, deviceId);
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

      // Request foreground location permission
      const { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
      if (fgStatus !== "granted") {
        setPermissionDenied(true);
        return;
      }
      setPermissionDenied(false);

      // Background permission
      void (async () => {
        try {
          const bg = await Location.requestBackgroundPermissionsAsync();
          if (bg.status === "granted") {
            const already = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => false);
            const savedVersion = await getLocationConfigVersion();
            const needsStart = !already || savedVersion !== LOCATION_CONFIG_VERSION;
            if (needsStart) {
              // Stop any stale registration so new intervals take effect.
              await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => {});
              await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
                accuracy: Location.Accuracy.High,
                distanceInterval: APP_CONFIG.backgroundLocationDistanceInterval,
                timeInterval: APP_CONFIG.backgroundLocationTimeInterval,
                foregroundService: {
                  notificationTitle: "Life360 Location Tracking",
                  notificationBody: "Sharing your location with your Circle",
                  notificationColor: "#007AFF",
                },
              });
              await setLocationConfigVersion(LOCATION_CONFIG_VERSION);
            }
          }
        } catch (e) {
          console.warn("Background location unavailable:", e);
        }
      })();

      // Live location updates — registered first so we never miss updates even
      // if the one-shot fix below fails (common on emulators/cold GPS).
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

      // Initial fix — best-effort, never blocks live updates.
      // 1. Last-known fix (up to 24 h old) for an instant map center.
      // 2. Provider status check so the chip can say "GPS is off" vs "waiting".
      // 3. Retry loop: keep trying a fresh fix every 20 s (10 s timeout per
      //    attempt) until we get one or the screen unmounts. Self-heals when
      //    the emulator's mock provider is stale or GPS needs a warm-up.

      // Provider status (fires once; non-fatal if it fails).
      try {
        setProviderStatus(await Location.getProviderStatusAsync());
      } catch {
        // Non-fatal — chip falls back to generic wording.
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
        // Ignore — retry loop below is the fallback.
      }

      if (!location && mounted) {
        void retryInitialLocation();
      }

      // Sync push token
      const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
      if (projectId) {
        try {
          const { status } = await Notifications.requestPermissionsAsync();
          if (status === "granted") {
            const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
            await syncPushToken(deviceId, pushToken.data);
          }
        } catch (e) {
          console.warn("Push token unavailable:", e instanceof Error ? e.message : e);
        }
      }

      // Flush offline queue
      await flushOfflineQueue(deviceId);

      // SSE is owned entirely by the appState effect below — one connection,
      // reconnected on foreground, torn down on background.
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
    const m = membersArray.find((x: any) => x.deviceId === selectedMember);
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
      // No location yet — decide message from provider status.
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
    if (!circleId || !myDeviceId) return;
    setCircleError(null);
    try {
      const circle = await apiGetCircle(circleId, myDeviceId);
      if (circle) {
        setCircleInviteCodeState(circle.inviteCode ?? null);
        applyCircle(circle);
      }
    } catch (err) {
      setCircleError(
        err instanceof Error ? err.message : "Failed to reload circle."
      );
    }
  }, [circleId, myDeviceId, applyCircle]);

  // --- Resync circle snapshot when app comes to foreground ---
  // SSE only delivers events emitted after it connects. On foreground we
  // refetch the server snapshot so any updates missed while backgrounded
  // (or while SSE was down) are shown immediately.
  useEffect(() => {
    if (appState !== "active" || !circleId || !myDeviceId) return;
    // Defer so setState isn't called synchronously inside the effect body.
    setTimeout(() => void reloadCircle(), 0);
  }, [appState, circleId, myDeviceId, reloadCircle]);

  // --- Reconnect SSE when coming to foreground ---
  useEffect(() => {
    if (appState !== "active" || !circleId || !myDeviceId) return;

    const controller = new AbortController();

    async function connectSSE() {
      try {
        await fetchSSE(
          `${APP_CONFIG.apiBase}/stream/circles/${circleId}?deviceId=${encodeURIComponent(myDeviceId!)}`,
          {
            signal: controller.signal,
            onMessage: (event: any) => {
              if (event.data) {
                try {
                  const data = JSON.parse(event.data);
                  if (data.type === "location_update" && data.deviceId) {
                    setMember({
                      deviceId: data.deviceId,
                      displayName: data.displayName ?? data.deviceId ?? "Unknown",
                      lat: data.lat,
                      lng: data.lng,
                      batteryLevel: data.batteryLevel ?? null,
                      isCharging: data.isCharging ?? false,
                      lastSeenAt: data.lastSeenAt,
                      placeId: data.placeId ?? null,
                      placeName: data.placeName ?? null,
                      distanceMeters: data.distanceMeters ?? null,
                      status: data.status,
                    });
                  } else if (data.type === "member_removed" && data.deviceId) {
                    removeMemberStore(data.deviceId);
                    setRoles((prev) => {
                      const { [data.deviceId]: _, ...rest } = prev;
                      return rest;
                    });
                    if (selectedMember === data.deviceId) {
                      setSelectedMember(null);
                      setActivePanel(null);
                    }
                  } else if (data.type === "member_updated" && data.deviceId && data.role) {
                    setRoles((prev) => ({ ...prev, [data.deviceId]: data.role }));
                  } else if (data.type === "sos") {
                    // Never alert the sender themselves (server already excludes
                    // the sender's SSE connection, but this is belt and braces).
                    if (data.deviceId === myDeviceId) return;

                    // De-dup reconnect storms: ignore a repeat of the same
                    // alert within 60 seconds.
                    const now = Date.now();
                    if (
                      lastSosRef.current &&
                      lastSosRef.current.deviceId === data.deviceId &&
                      now - lastSosRef.current.receivedAt < 60_000
                    ) {
                      return;
                    }
                    lastSosRef.current = { deviceId: data.deviceId, receivedAt: now };

                    setSosAlert({
                      deviceId: data.deviceId,
                      displayName: data.displayName ?? null,
                      lat: typeof data.lat === "number" ? data.lat : 0,
                      lng: typeof data.lng === "number" ? data.lng : 0,
                      receivedAt: now,
                    });
                  }
                } catch {
                  // Ignore parse errors
                }
              }
            },
            onOpen: () => {
              // Live stream is up — clear any offline banner from SSE failures.
              markReachable();
              // Reseed member positions from the server so we recover any
              // updates that were missed while the SSE stream was disconnected.
              void reloadCircle();
            },
            // Auto-reconnect instead of throwing: expo-sse backs off with
            // exponential backoff + jitter. Returning a number overrides the
            // base delay; returning void lets the library choose.
            onError: (err: Error) => {
              markUnreachable(err);
              console.warn("SSE transport error, retrying:", err.message);
              return 3000;
            },
          }
        );
      } catch {
        // Signal aborted (background/unmount) — nothing to do.
      }
    }

    connectSSE();

    return () => {
      controller.abort();
    };
  }, [
    appState,
    circleId,
    myDeviceId,
    setMember,
    removeMemberStore,
    reloadCircle,
    markReachable,
    markUnreachable,
  ]);

  // --- Circle switcher: save, reseed members, reconnect SSE ---
  const handleCircleChange = useCallback(
    async (id: string, name: string) => {
      setActivePanel(null);
      setCircleIdState(id);
      setCircleNameState(name);
      await setCircleId(id);
      try {
        setCircleError(null);
        const circle = await apiGetCircle(id, myDeviceId ?? undefined);
        if (circle) {
          setCircleInviteCodeState(circle.inviteCode ?? null);
          applyCircle(circle);
        }
      } catch (err) {
        // Keep the previous members visible on failure — never blank the map.
        setCircleError(
          err instanceof Error ? err.message : "Failed to switch circle."
        );
      }
    },
    [myDeviceId, applyCircle]
  );

  const sendCurrentLocation = useCallback(async () => {
    const deviceId = await getDeviceId();
    if (!deviceId || !location) return;

    try {
      const batteryLevel = await Battery.getBatteryLevelAsync();
      const batteryState = await Battery.getBatteryStateAsync();
      const isCharging =
        batteryState === Battery.BatteryState.CHARGING ||
        batteryState === Battery.BatteryState.FULL;

      const point = {
        lat: location.coords.latitude,
        lng: location.coords.longitude,
        batteryLevel: Math.round(batteryLevel * 100),
        isCharging,
        recordedAt: new Date().toISOString(),
      };

      await sendLocationsBatch(deviceId, [point]);
    } catch {
      const point = {
        lat: location.coords.latitude,
        lng: location.coords.longitude,
        batteryLevel: null,
        isCharging: false,
        recordedAt: new Date().toISOString(),
      };

      // Queue offline — SQLite calls guarded so they can't re-reject here.
      try {
        const currentCount = await getOfflineQueueCount();
        const spaceLeft = MAX_QUEUE_SIZE - currentCount;
        if (spaceLeft > 0) {
          await enqueueOfflinePoints(deviceId, JSON.stringify([point]));
        }
      } catch (e) {
        console.warn("Offline queue unavailable:", e instanceof Error ? e.message : e);
      }
    }
  }, [location]);

  useEffect(() => {
    if (!location) return;
    void sendCurrentLocation();
  }, [location, sendCurrentLocation]);

  const handleSOS = useCallback(async () => {
    if (!circleId || !location) return;
    setActivePanel("sos");
  }, [circleId, location]);

  const handleViewSosOnMap = useCallback(
    (alert: { deviceId: string; lat: number; lng: number }) => {
      if (alert.lat != null && alert.lng != null) {
        cameraRef.current?.flyTo({
          center: [alert.lng, alert.lat],
          zoom: 16,
          duration: 800,
        });
        // Only open the member sheet if we already know this member; the
        // matching location_update SSE frame will populate the pin shortly.
        const m = Object.values(members)
          .filter(Boolean)
          .find((x) => x.deviceId === alert.deviceId);
        if (m) {
          setSelectedMember(alert.deviceId);
          setActivePanel("member");
        }
      }
    },
    [members],
  );

  if (permissionDenied) {
    return (
      <View style={styles.permissionContainer}>
        <StatusBar style="dark" />
        <SolidSurface style={styles.permissionCard} washColor="#FFFFFF">
          <Text style={styles.permissionTitle}>Location permission needed</Text>
          <Text style={styles.permissionText}>
            Allow location access &quot;While using the app&quot; to see yourself and
            circle members on the map.
          </Text>
          <GlassButton
            variant="primary"
            onPress={() => Linking.openSettings()}
            fullWidth
          >
            Open Settings
          </GlassButton>
        </SolidSurface>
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
        >
          <Camera
            ref={cameraRef}
            initialViewState={{ center: [0, 0], zoom: 1 }}
          />
          {myMarker}
          {memberMarkers}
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
            inviteCode={circleInviteCode}
            memberCount={membersArray.length}
            onCircleChange={handleCircleChange}
            onSettings={() => router.push("/circle-settings")}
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
                ? "GPS is off — tap to open settings."
                : locatingStage === "stalled"
                  ? "Still locating… check that GPS is on. Tap to retry."
                  : "Getting your location…"}
            </Text>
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
        {selectedMemberData && selectedMember && mapReady && (
          <MemberCallout
            mapRef={mapRef}
            lng={selectedMemberData.lng}
            lat={selectedMemberData.lat}
            cameraKey={cameraKey}
            presence={presence}
            member={selectedMemberData}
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
            roles={roles}
            myLat={location?.coords.latitude ?? null}
            myLng={location?.coords.longitude ?? null}
            selectedDeviceId={selectedMember}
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
            memberCount={membersArray.filter((m) => m.deviceId !== myDeviceId).length}
          />
        </GlassSheet>

        {/* Incoming SOS alert — full attention, above every sheet. */}
        <SosAlertDialog
          visible={!!sosAlert}
          alert={sosAlert}
          myDeviceId={myDeviceId}
          myLat={location?.coords.latitude ?? null}
          myLng={location?.coords.longitude ?? null}
          onDismiss={() => setSosAlert(null)}
          onViewOnMap={handleViewSosOnMap}
        />

        {/* Circle load failure — honest error with a Retry that re-seeds members. */}
        {circleError && (
          <ErrorNotice
            title="Couldn't load your circle"
            message={circleError}
            onRetry={reloadCircle}
          />
        )}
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
