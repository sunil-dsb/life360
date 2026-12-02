import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as Location from "expo-location";
import * as Battery from "expo-battery";
import * as Notifications from "expo-notifications";
import { AppState, AppStateStatus, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { Map, Camera, Marker, GeoJSONSource, Layer, type MapRef } from "@maplibre/maplibre-react-native";
import { fetchSSE } from "@dawidzawada/expo-sse";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { BlurTargetView } from "expo-blur";
import {
  GlassIconButton,
} from "@/shared/components";
import {
  glassButton,
  GLASS_PURPLE,
  GLASS_INK,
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
  MemberBubble,
} from "@/features/locations/components";
import { circlePolygon } from "@/features/locations/utils/geo";

const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";
const MAX_QUEUE_SIZE = 200;
const WATCH_DISTANCE_INTERVAL = 20; // meters
const WATCH_TIME_INTERVAL = 15000; // ms

async function connectSSE(
  circleId: string,
  signal: AbortSignal,
  onLocationUpdate: (data: any) => void
) {
  try {
    fetchSSE(
      `${APP_CONFIG.apiBase}/stream/circles/${circleId}`,
      {
        signal,
        onMessage: (event: any) => {
          if (event.data) {
            try {
              const data = JSON.parse(event.data);
              if (data.type === "location_update") {
                onLocationUpdate(data);
              }
            } catch {
              // Ignore parse errors
            }
          }
        },
      }
    );
  } catch {
    // SSE disconnected - will reconnect on foreground
  }
}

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
      } catch {
        // Skip malformed entries
      }
      await removeOfflineQueueItem(q.id);
    }

    if (batch.length > 0) {
      await sendLocationsBatch(deviceId, batch);
    }
  } catch {
    console.error("Failed to flush offline queue:");
  }
};

export default function MapScreen() {
  const router = useRouter();
  const cameraRef = useRef<React.ComponentRef<typeof Camera>>(null);
  const mapRef = useRef<MapRef | null>(null);
  const mapBlurRef = React.useRef<React.ElementRef<typeof View> | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const centeredOnce = useRef(false);
  const [circleId, setCircleIdState] = useState<string | null>(null);
  const [circleName, setCircleNameState] = useState<string | null>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [appState, setAppState] = useState<AppStateStatus>("active");
  const [mapReady, setMapReady] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);
  const [satellite, setSatellite] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [showSos, setShowSos] = useState(false);

  const { members, setMember, setMembers } = useLocationStore();
  const membersArray = Object.values(members).filter(Boolean);

  // --- Map style (streets vs satellite) ---

  // --- My marker ---
  const myMarker = location ? (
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

  // --- Member markers (glass letter badges) ---
  const memberMarkers = membersArray.map((member: any) => {
    const isSelected = selectedMember === member.deviceId;
    return (
      <Marker
        key={member.deviceId}
        id={member.deviceId}
        lngLat={[member.lng, member.lat]}
        anchor="bottom"
        onPress={() => setSelectedMember(member.deviceId)}
      >
        <View
          style={[
            styles.memberMarker,
            isSelected && { borderColor: GLASS_PURPLE, borderWidth: 2 },
          ]}
        >
          <Text style={styles.memberInitial}>
            {(member.displayName ?? member.deviceId ?? "?").charAt(0).toUpperCase()}
          </Text>
        </View>
      </Marker>
    );
  });

  // --- Selected member radius circle (GeoJSON layer) ---
  const selectedMemberData = membersArray.find(
    (m: any) => m.deviceId === selectedMember
  );

  // --- AppState lifecycle: background -> abort SSE, active -> reconnect ---
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      setAppState(nextAppState);
    });
    return () => subscription.remove();
  }, []);

  const recenter = useCallback(() => {
    if (!location) return;
    cameraRef.current?.jumpTo({
      center: [location.coords.longitude, location.coords.latitude],
      zoom: APP_CONFIG.defaultMapZoom,
    });
  }, [location]);

  // --- Initialize: load circleId, load circle data, start tracking, sync push token, connect SSE ---
  useEffect(() => {
    let mounted = true;

    async function init() {
      const deviceId = await getDeviceId();
      if (!deviceId) return;

      // Load saved circleId
      const savedCircleId = await getCircleId();
      if (savedCircleId && mounted) {
        setCircleIdState(savedCircleId);
        try {
          const circle = await apiGetCircle(savedCircleId);
          if (circle && mounted) {
            setCircleNameState(circle.name);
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
                }));
              setMembers(seeded);
            }
          }
        } catch {
          // circle fetch failed; continue with empty state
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
            if (!already) {
              await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
                accuracy: Location.Accuracy.Balanced,
                distanceInterval: APP_CONFIG.backgroundLocationDistanceInterval,
                timeInterval: APP_CONFIG.backgroundLocationTimeInterval,
                foregroundService: {
                  notificationTitle: "Life360 Location Tracking",
                  notificationBody: "Sharing your location with your Circle",
                  notificationColor: "#007AFF",
                },
              });
            }
          }
        } catch (e) {
          console.warn("Background location unavailable:", e);
        }
      })();

      // Initial fix
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (mounted) setLocation(loc);

      // Live location updates
      const sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          distanceInterval: WATCH_DISTANCE_INTERVAL,
          timeInterval: WATCH_TIME_INTERVAL,
        },
        (next) => {
          if (mounted) setLocation(next);
        }
      );
      watchRef.current = sub;

      // Sync push token
      const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
      if (projectId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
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

      // Connect SSE
      const effectiveCircleId = savedCircleId;
      if (effectiveCircleId && mounted) {
        const controller = new AbortController();
        connectSSE(effectiveCircleId, controller.signal, (data) => {
          if (mounted && data?.deviceId) {
            setMember({
              deviceId: data.deviceId,
              displayName: data.displayName ?? data.deviceId ?? "Unknown",
              lat: data.lat,
              lng: data.lng,
              batteryLevel: data.batteryLevel ?? null,
              isCharging: data.isCharging ?? false,
              lastSeenAt: data.lastSeenAt,
            });
          }
        });
      }
    }

    init();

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

  // --- Reconnect SSE when coming to foreground ---
  useEffect(() => {
    if (appState !== "active" || !circleId) return;

    const controller = new AbortController();

    async function connectSSE() {
      try {
        fetchSSE(
          `${APP_CONFIG.apiBase}/stream/circles/${circleId}`,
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
                    });
                  }
                } catch {
                  // Ignore parse errors
                }
              }
            },
          }
        );
      } catch {
        // SSE disconnected
      }
    }

    connectSSE();

    return () => {
      controller.abort();
    };
  }, [appState, circleId, setMember]);

  // --- Circle switcher: save, reseed members, reconnect SSE ---
  const handleCircleChange = useCallback(
    async (id: string, name: string) => {
      setCircleIdState(id);
      setCircleNameState(name);
      await setCircleId(id);
      try {
        const circle = await apiGetCircle(id);
        if (circle) {
          setMembers([]);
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
              }));
            setMembers(seeded);
          }
        }
      } catch {
        // ignore
      }
    },
    [setMembers]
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

      const currentCount = await getOfflineQueueCount();
      const spaceLeft = MAX_QUEUE_SIZE - currentCount;
      if (spaceLeft > 0) {
        await enqueueOfflinePoints(deviceId, JSON.stringify([point]));
      }
    }
  }, [location]);

  useEffect(() => {
    if (!location) return;
    sendCurrentLocation();
  }, [location, sendCurrentLocation]);

  const handleSOS = useCallback(async () => {
    if (!circleId || !location) return;
    setShowSos(true);
  }, [circleId, location]);

  if (permissionDenied) {
    return (
      <View style={styles.permissionContainer}>
        <StatusBar style="auto" />
        <View style={styles.permissionCard}>
          <Text style={styles.permissionTitle}>Location permission needed</Text>
          <Text style={styles.permissionText}>
            Allow location access &quot;While using the app&quot; to see yourself and
            circle members on the map.
          </Text>
          <TouchableOpacity style={styles.openSettingsButton} onPress={() => Linking.openSettings()}>
            <Text style={styles.openSettingsText}>Open Settings</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="auto" />

      {/* Map wrapped in blur target so GlassSurface overlays can blur the map on Android 12+ */}
      <BlurTargetView ref={mapBlurRef} style={styles.mapFill} collapsable={false}>
        <Map
          ref={mapRef}
          style={styles.map}
          mapStyle={satellite ? (MAP_STYLE_SATELLITE as unknown as StyleSpecification) : MAP_STYLE_STREETS}
          logo={false}
          attribution
          androidView="texture"
          onDidFinishLoadingMap={() => {
            setMapReady(true);
            console.log("Map style loaded");
          }}
          onDidFailLoadingMap={(e) => console.warn("Map style failed:", e.nativeEvent)}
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
              data={circlePolygon(selectedMemberData.lat, selectedMemberData.lng, 250)}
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
      </BlurTargetView>

      {/* Header: circle menu (left) + mail / chat (right) */}
      <View style={styles.header}>
        <CircleMenu
          circleId={circleId}
          circleName={circleName}
          onCircleChange={handleCircleChange}
          onSettings={() => router.push("/circle-settings")}
        />
        <View style={styles.headerRight}>
          <GlassIconButton
            icon="mail-outline"
            onPress={() => setShowActivity(true)}
            tint={GLASS_INK}
          />
          <GlassIconButton
            icon="chatbubbles-outline"
            onPress={() => setShowMembers(true)}
            tint={GLASS_INK}
            style={styles.secondaryButton}
          />
        </View>
      </View>

      {/* Right stack: locate / layers / plus */}
      <View style={styles.rightStack}>
        <GlassIconButton
          icon="navigate-outline"
          onPress={recenter}
          tint={GLASS_PURPLE}
          style={styles.primaryButton}
        />
        <GlassIconButton
          icon={satellite ? "layers-outline" : "layers"}
          onPress={() => setSatellite(!satellite)}
          tint={GLASS_INK}
        />
        <GlassIconButton
          icon="add-outline"
          onPress={() => router.push("/places")}
          tint={GLASS_PURPLE}
          style={styles.primaryButton}
        />
      </View>

      {/* Bottom-left: Set Up SOS */}
      <TouchableOpacity style={styles.sosPill} onPress={handleSOS} disabled={!circleId || !location}>
        <Text style={styles.sosText}>
          {!circleId || !location ? "Set Up SOS" : "SOS"}
        </Text>
      </TouchableOpacity>

      {/* MemberBubble overlay: absolute positioned by pixel projection */}
      {selectedMemberData && selectedMember && mapReady && (
        <MemberBubble
          mapRef={mapRef}
          lng={selectedMemberData.lng}
          lat={selectedMemberData.lat}
          deviceId={selectedMemberData.deviceId}
          initials={selectedMemberData.displayName.charAt(0).toUpperCase()}
          displayName={selectedMemberData.displayName}
          batteryLevel={selectedMemberData.batteryLevel}
          isCharging={selectedMemberData.isCharging}
          lastSeenAt={selectedMemberData.lastSeenAt}
        />
      )}

      {/* Sheets */}
      <MembersSheet visible={showMembers} onClose={() => setShowMembers(false)} />
      <ActivitySheet visible={showActivity} onClose={() => setShowActivity(false)} />
      <SosSheet
        visible={showSos}
        onClose={() => setShowSos(false)}
        lat={location?.coords.latitude ?? 0}
        lng={location?.coords.longitude ?? 0}
      />
    </SafeAreaView>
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
    top: Platform.OS === "android" ? 50 : 20,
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
  primaryButton: {
    backgroundColor: "rgba(124, 58, 237, 0.15)",
    borderColor: "rgba(255,255,255,0.6)",
  },
  secondaryButton: {
    backgroundColor: "rgba(255,255,255,0.7)",
  },
  rightStack: {
    position: "absolute",
    top: Platform.OS === "android" ? 110 : 80,
    right: 16,
    gap: 10,
  },
  sosPill: {
    position: "absolute",
    bottom: Platform.OS === "android" ? 30 : 20,
    left: 16,
    ...glassButton(),
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.12)",
  },
  sosText: {
    fontSize: 14,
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
  memberMarker: {
    alignItems: "center",
    justifyContent: "center",
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.85)",
    borderWidth: 1,
    borderColor: "#FFFFFF",
    overflow: "hidden",
  },
  memberInitial: {
    fontSize: 12,
    fontWeight: "bold",
    color: GLASS_INK,
  },
  permissionContainer: {
    flex: 1,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  permissionCard: {
    backgroundColor: "#f2f2f2",
    borderRadius: 12,
    padding: 24,
    alignItems: "center",
    maxWidth: 300,
  },
  permissionTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },
  permissionText: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 20,
  },
  openSettingsButton: {
    backgroundColor: "#007AFF",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  openSettingsText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 14,
  },
});
