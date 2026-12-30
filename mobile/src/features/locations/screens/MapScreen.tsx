import { useRouter, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import * as Battery from "expo-battery";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  Vibration,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { Map, Camera, GeoJSONSource, Layer, type MapRef } from "@maplibre/maplibre-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  GlassBlurTarget,
  GlassIconButton,
  GlassPill,
  GlassSheet,
  GlassSurface,
  Presence,
  showDialog,
} from "@/shared/components";
import { TopScrim } from "@/shared/components/TopScrim";
import {
  BUTTON_INK_ROSE,
  SCREEN_BACKGROUND,
  buttonGlassOverlay,
  buttonHalo,
  glassButton,
  GLASS_PURPLE,
  GLASS_INK,
  GLASS_INK_ON_PURPLE,
  GLASS_INK_MUTED,
  GLASS_RADIUS_LG,
} from "@/shared/theme/glass";
import { ProfileAvatar } from "@/features/settings/components/ProfileAvatar";
import { MAP_STYLES, MAP_STYLE_GROUPS, type MapStyleId } from "@/lib/mapStyles";
import { APP_CONFIG } from "@/lib/config";
import { verifyActiveDeviceSession } from "@/features/auth/services/remoteSignOut";
import {
  getCircle as apiGetCircle,
  getMyCircles,
  type CircleSummaryDto,
} from "@/features/circles/services/circles";
import {
  clearCircleClientCaches,
  isCircleAccessLostError,
} from "@/features/circles/services/circleCleanup";
import { usePlacesStore } from "@/features/places/store/placesStore";
import {
  DEFAULT_CIRCLE_ICON,
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import {
  flushPendingLocations,
  queueAndUploadLocations,
} from "@/features/locations/services/locationQueue";
import { shouldWriteForegroundPoint } from "@/features/locations/services/foregroundCadence";
import { evaluateSampling } from "@/features/locations/tasks/sampling";
import {
  clearLocalGeofenceForCircle,
  clearLocalGeofenceForCircleSwitch,
  processLocationFixForGeofence,
  syncPlaceCache,
} from "@/features/locations/services/localGeofence";
import { flushPlaceEvents } from "@/features/locations/services/placeEventQueue";
import { getCurrentUserId, supabase, syncRealtimeAuth } from "@/lib/supabase";
import { useLocationStore } from "@/features/locations/store/locationStore";
import {
  cancelSOS,
  getActiveSosForCircle,
  getSosEventById,
} from "@/features/locations/services/locations";
import type { CircleActivityItem, LocationPoint } from "@/features/locations/types";
import type { PendingMapFocus } from "@/features/notifications/types";
import {
  PlaceCircles,
  PlaceMarkers,
  type MapPlace,
} from "@/features/places/components/PlaceLayers";
import {
  getCircleId,
  setCircleId,
  getSharingPaused,
  getLastCapturedLocation,
  setLastCapturedLocation,
} from "@/lib/db";
import {
  applySharingPaused,
  startBackgroundSharing,
  syncPendingSharingState,
} from "@/features/locations/services/sharing";
import {
  CircleMenu,
  MembersSheet,
  PlaceActivitySheet,
  SosSheet,
  SosAlertDialog,
  MemberPin,
  MemberClusterPin,
  MyLocationMarker,
  PinFanOverlay,
  DevPinSimulator,
  MemberCallout,
  MemberSheet,
  MapVisibilityToggle,
  MapVisibilityMenu,
  type MapVisibilityFilter,
  NotificationEventMapOverlay,
  NotificationEventBanner,
  NotificationEventCard,
} from "@/features/locations/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { formatUserFacingError } from "@/shared/utils/errorMessage";
import { getEmergencyContacts } from "@/features/settings/services/emergencyContacts";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useAppBootStore } from "@/shared/store/appBootStore";
import { useConnectionStore } from "@/shared/store/connectionStore";
import { isDevDummyUserId } from "@/features/locations/dev/devSimulatorStore";
import { useMemberPresence } from "@/features/locations/hooks/useMemberPresence";
import { useClusterFanController } from "@/features/locations/hooks/useClusterFanController";
import { useMapLayerPresence } from "@/features/locations/hooks/useMapLayerPresence";
import { useReverseGeocode } from "@/features/locations/hooks/useReverseGeocode";
import { circlePolygon, haversineMeters } from "@/features/locations/utils/geo";
import { openGoogleMapsDirections } from "@/features/locations/utils/directions";
import {
  EVENT_FIT_BOTH_MAX_METERS,
  buildEventFocusDeltaText,
  buildEventTrailGeoJson,
  computeCircleBounds,
  computePairBounds,
  fallbackEventTitle,
  formatEventTimestamp,
  extractFocusCoords,
  isNotificationEventFocus,
  resolveEventBody,
  resolveEventFocusTheme,
} from "@/features/locations/utils/notificationEventFocus";
import { usePermissionStore } from "@/features/permissions/store/permissionStore";
import {
  cancelLocationBlockedNotification,
  cancelPermissionReminderNotification,
  openLocationSettings,
  openPermissionSettings,
  postLocationBlockedNotification,
  postPermissionReminderNotification,
  promptForLocationSettings,
  requestBackgroundLocationOrSettings,
  requestForegroundLocationOrSettings,
  type PermissionState,
} from "@/features/permissions/services/permissions";
import { setLocationAlertsEnabled } from "@/features/permissions/services/locationAlert";
import { PermissionSetup } from "@/features/permissions/components/PermissionSetup";
import { PermissionChecklistSheet } from "@/features/permissions/components/PermissionChecklistSheet";
import {
  LocationSettingsModal,
  type LocationBlockReason,
} from "@/features/permissions/components/LocationSettingsModal";
import { stopSosAlarm } from "@/features/notifications/services/sosAlarm";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import { getNotificationPreferences } from "@/features/settings/services/notifications";
import { isSosAlarmMutedNow } from "@/features/settings/services/sosMutePolicy";

const WATCH_DISTANCE_INTERVAL = 0; // meters , time-based, live feel
const WATCH_TIME_INTERVAL = 3000; // ms , 3s sampling
const CAMERA_FOCUS_DURATION_MS = 700;
let mapRealtimeSeq = 0;

function hasLocationSettings(
  status: Location.LocationProviderStatus | null
): boolean {
  if (!status) return true;
  if (Platform.OS === "android") {
    return (
      status.networkAvailable !== false &&
      status.locationServicesEnabled !== false
    );
  }
  return status.gpsAvailable ?? status.locationServicesEnabled;
}

/**
 * Why the blocking location modal should show, in fix-order precedence:
 * foreground permission revoked first, then device services off, then
 * background location revoked. "undetermined" never blocks: the first-run
 * setup flow owns asking until the user has been through it. Returns null
 * when location can be used.
 */
function locationBlockReasonFor(input: {
  foregroundStatus: string;
  backgroundStatus: string | null;
  providerStatus: Location.LocationProviderStatus | null;
}): LocationBlockReason | null {
  if (input.foregroundStatus === "denied") return "permission";
  if (
    Platform.OS === "android" &&
    !hasLocationSettings(input.providerStatus)
  ) {
    return "services";
  }
  if (
    input.foregroundStatus === "granted" &&
    input.backgroundStatus === "denied"
  ) {
    return "background";
  }
  return null;
}

function missingPermissionKeys(state: PermissionState): string[] {
  const missing: string[] = [];
  // GPS / location services are handled by the locating pill, not as a
  // permission that the Allow / Open Settings modal can grant.
  if (state.locationForeground !== "granted") {
    missing.push("locationForeground");
  }
  if (
    state.locationForeground === "granted" &&
    state.locationBackground !== "granted"
  ) {
    missing.push("locationBackground");
  }
  if (state.notifications !== "granted") missing.push("notifications");
  if (state.batteryOptimization === "not-exempt") {
    missing.push("batteryOptimization");
  }
  if (state.dndAccess === false) {
    missing.push("dndAccess");
  }
  return [...new Set(missing)];
}

export default function MapScreen() {
  const router = useRouter();
  const cameraRef = useRef<React.ComponentRef<typeof Camera>>(null);
  const mapRef = useRef<MapRef | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const foregroundUploadInFlightRef = useRef(false);
  const foregroundLocalChainRef = useRef<Promise<void>>(Promise.resolve());
  const centeredOnce = useRef(false);

  // Shared animated camera focus for member selection, SOS and recentering,
  // matching the original member-selection fly-to feel while preserving
  // deeper zoom levels (>= zoom) so zooming in to inspect pins never snaps back out.
  const focusCamera = useCallback(
    (
      lat: number,
      lng: number,
      zoom: number = APP_CONFIG.defaultMapZoom,
      preserveHigherZoom = true,
    ) => {
      void (async () => {
        let targetZoom = zoom;
        if (preserveHigherZoom && mapRef.current) {
          const currentZoom = await mapRef.current.getZoom().catch(() => null);
          if (currentZoom != null && Number.isFinite(currentZoom)) {
            targetZoom = Math.max(currentZoom, zoom);
          }
        }
        cameraRef.current?.flyTo({
          center: [lng, lat],
          zoom: Math.min(APP_CONFIG.maxMapZoom, targetZoom),
          duration: CAMERA_FOCUS_DURATION_MS,
        });
      })();
    },
    []
  );

  const handleMemberDirections = useCallback((lat: number, lng: number) => {
    void openGoogleMapsDirections(lat, lng).catch(() => {
      Alert.alert(
        "Couldn't open Google Maps",
        "Directions could not be opened. Please try again."
      );
    });
  }, []);
  const [circleId, setCircleIdState] = useState<string | null>(null);
  const [circleName, setCircleNameState] = useState<string | null>(null);
  const [circleIcon, setCircleIcon] = useState<CircleIcon>(DEFAULT_CIRCLE_ICON);
  const [places, setPlaces] = useState<MapPlace[]>([]);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [appState, setAppState] = useState<AppStateStatus>("active");
  const [mapReady, setMapReady] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [permissionChecked, setPermissionChecked] = useState(false);
  const [locationSettingsRequired, setLocationSettingsRequired] = useState(false);
  const [locationBlockReason, setLocationBlockReason] =
    useState<LocationBlockReason | null>(null);
  const [locatingStage, setLocatingStage] = useState<"initial" | "stalled" | "gpsOff" | null>(null);
  const [providerStatus, setProviderStatus] = useState<Location.LocationProviderStatus | null>(null);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);
  const [mapFilter, setMapFilter] = useState<MapVisibilityFilter>("both");

  const profileScale = useMemo(() => new Animated.Value(1), []);
  const handleProfilePressIn = useCallback(() => {
    Animated.timing(profileScale, {
      toValue: 0.92,
      duration: 80,
      useNativeDriver: true,
    }).start();
  }, [profileScale]);
  const handleProfilePressOut = useCallback(() => {
    Animated.spring(profileScale, {
      toValue: 1,
      damping: 20,
      stiffness: 150,
      useNativeDriver: true,
    }).start();
  }, [profileScale]);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const mountedRef = useRef(false);
  const hasLocationRef = useRef(!!location);
  const permissionDeniedRef = useRef(false);
  const locationSettingsRequiredRef = useRef(false);
  const locationBlockReasonRef = useRef<LocationBlockReason | null>(null);
  const isRetryingRef = useRef(false);
  const [mapStyleId, setMapStyleId] = useState<MapStyleId>("streets");
  const [stylePickerOpen, setStylePickerOpen] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const activeMapStyle =
    MAP_STYLES.find((option) => option.id === mapStyleId) ?? MAP_STYLES[0];
  const mapPitch = activeMapStyle.pitch ?? 0;
  const [orientationLocked, setOrientationLocked] = useState(true);
  const [orientationMisaligned, setOrientationMisaligned] = useState(false);
  const orientationRef = useRef({ bearing: 0, pitch: mapPitch });

  // Store camera orientation in a ref and only touch React state when the
  // compass reset button's visibility actually flips. Updating state every
  // region event re-rendered the whole map screen on every frame of a rotate.
  const syncMapOrientation = useCallback(
    (next: { bearing?: number; pitch?: number }) => {
      const prev = orientationRef.current;
      const rawBearing =
        typeof next.bearing === "number" ? next.bearing : prev.bearing;
      const bearing = ((rawBearing % 360) + 540) % 360 - 180;
      const pitch =
        typeof next.pitch === "number" ? next.pitch : prev.pitch;
      if (
        Math.abs(bearing - prev.bearing) < 0.5 &&
        Math.abs(pitch - prev.pitch) < 0.5
      ) {
        return;
      }
      orientationRef.current = { bearing, pitch };
      const misaligned =
        Math.abs(bearing) > 0.5 || Math.abs(pitch - mapPitch) > 0.5;
      setOrientationMisaligned((current) =>
        current === misaligned ? current : misaligned
      );
    },
    [mapPitch]
  );

  // True while the map camera is moving. The callout hides during motion and
  // re-projects once the camera settles instead of chasing every frame.
  const [mapMoving, setMapMoving] = useState(false);
  const mapMovingRef = useRef(false);
  const markMapMoving = useCallback((moving: boolean) => {
    if (mapMovingRef.current === moving) return;
    mapMovingRef.current = moving;
    setMapMoving(moving);
  }, []);

  const resetMapAlignment = useCallback(() => {
    cameraRef.current?.setStop({
      bearing: 0,
      pitch: mapPitch,
      duration: 500,
    });
  }, [mapPitch]);

  const handleToggleOrientationLock = useCallback(() => {
    const next = !orientationLocked;
    setOrientationLocked(next);
    if (next) resetMapAlignment();
  }, [orientationLocked, resetMapAlignment]);
  const [activePanel, setActivePanel] = useState<"members" | "place-events" | "sos" | "circle-menu" | "member" | null>(null);
  const [sosLockDismiss, setSosLockDismiss] = useState(false);
  const insets = useSafeAreaInsets();
  const [cameraKey, setCameraKey] = useState(0);

  // Incoming SOS alert shown to circle members (never the sender).
  const [sosAlert, setSosAlert] = useState<{
    eventId: string | null;
    userId: string;
    displayName: string | null;
    circleName?: string | null;
    lat: number;
    lng: number;
    receivedAt: number;
  } | null>(null);
  // Quiet banner shown instead of the ringing modal when SOS alarm is muted.
  const [sosMutedBanner, setSosMutedBanner] = useState<{
    eventId: string | null;
    userId: string;
    displayName: string | null;
    lat: number;
    lng: number;
  } | null>(null);
  // Active SOS owned by this user, so the sender can cancel it later.
  const [myActiveSos, setMyActiveSos] = useState<{
    id: string;
    createdAt: number;
    relatedIds?: string[];
  } | null>(null);
  const [myCircles, setMyCircles] = useState<CircleSummaryDto[]>([]);
  const circleNameRef = useRef<string | null>(circleName);
  useEffect(() => {
    circleNameRef.current = circleName;
  }, [circleName]);
  const lastSosRef = useRef<{
    eventId: string | null;
    userId: string;
    receivedAt: number;
  } | null>(null);
  const circleMemberIdsRef = useRef<Set<string>>(new Set());

  // Sharing pause state.
  const [sharingPaused, setSharingPaused] = useState(false);

  // Permission setup + permission sheet state.
  const bootComplete = useAppBootStore((s) => s.bootComplete);
  const permissionSetupDone = usePermissionStore((s) => s.setupDone);
  const permissionSetupHydrated = usePermissionStore((s) => s.hydrated);
  const [showChecklistSheet, setShowChecklistSheet] = useState(false);
  const [missingKeys, setMissingKeys] = useState<string[]>([]);
  const [permissionState, setPermissionState] = useState<PermissionState | null>(null);

  // Foreground place arrival/left banner from place_events Realtime.
  const [placeEventBanner, setPlaceEventBanner] = useState<string | null>(null);
  const [placeEventsReloadKey, setPlaceEventsReloadKey] = useState(0);
  const lastPlaceEventIdRef = useRef<number | null>(null);
  const placeEventTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  type ActiveEventFocus = {
    id: number;
    focus: PendingMapFocus;
    resolvedLat: number | null;
    resolvedLng: number | null;
    resolvedPlaceId: string | null;
    isSosActive: boolean | null;
    sosCancelledAt: string | null;
    viewMode: "event" | "live";
  };
  const [eventFocus, setEventFocus] = useState<ActiveEventFocus | null>(null);
  const eventFocusSeqRef = useRef(0);
  const lastFramedEventKeyRef = useRef<string | null>(null);

  const clearEventFocus = useCallback((clearMatchingPlace = true) => {
    eventFocusSeqRef.current += 1;
    lastFramedEventKeyRef.current = null;
    setEventFocus((current) => {
      if (clearMatchingPlace && current) {
        const placeIdToClear = current.resolvedPlaceId ?? current.focus.placeId ?? null;
        if (placeIdToClear) {
          setSelectedPlaceId((prev) => (prev === placeIdToClear ? null : prev));
        }
      }
      return null;
    });
  }, []);

  const { members, setMember, setMembers, setMemberSharingPaused } = useLocationStore();
  const membersArray = Object.values(members).filter(Boolean);
  const authUserId = useAuthStore((s) => s.userId);
  const authStatus = useAuthStore((s) => s.status);
  const myDisplayName = useAuthStore((s) => s.displayName);
  const myAvatarUrl = useAuthStore((s) => s.avatarUrl);
  const markMapReady = useAuthStore((s) => s.markMapReady);
  const unreadNotificationCount = useNotificationInboxStore(
    (s) => s.unreadCount
  );
  const refreshUnreadNotifications = useNotificationInboxStore(
    (s) => s.refreshUnreadCount
  );
  const setSosMutedUntil = useNotificationInboxStore(
    (s) => s.setSosMutedUntil
  );
  const pendingMapFocus = useNotificationInboxStore((s) => s.pendingMapFocus);
  const consumePendingMapFocus = useNotificationInboxStore(
    (s) => s.consumePendingMapFocus
  );

  // When first-run permission setup is blocking the map from mounting, the
  // map-load callbacks that call markMapReady() can never fire. Mark ready now
  // so BootSplash completes and reveals PermissionSetup underneath.
  useEffect(() => {
    if (permissionSetupHydrated && !permissionSetupDone) markMapReady();
  }, [permissionSetupDone, permissionSetupHydrated, markMapReady]);

  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [circleError, setCircleError] = useState<string | null>(null);
  const connStatus = useConnectionStore((s) => s.status);
  const reconnectSeq = useConnectionStore((s) => s.reconnectSeq);
  const lastReconnectSeqRef = useRef(reconnectSeq);

  // Retry a failed sharing-state sync and queued place events as soon as
  // connectivity returns.
  useEffect(() => {
    if (connStatus !== "online") return;
    void syncPendingSharingState().catch(() => false);
    if (myUserId) void flushPlaceEvents(myUserId).catch(() => undefined);
  }, [connStatus, myUserId]);

  // Preload emergency contacts and circle list once signed in so SosSheet
  // knows its exact final height on frame 1 (no jump) and shows the multi-circle
  // toggle immediately for users in 2+ circles.
  useEffect(() => {
    if (!myUserId) return;
    void getEmergencyContacts().catch(() => undefined);
    void getMyCircles()
      .then((rows) => {
        if (mountedRef.current) setMyCircles(rows);
      })
      .catch(() => undefined);
  }, [myUserId, circleId]);

  const applyCircle = useCallback(
    (circle: any) => {
      setCircleNameState(circle.name);
      setCircleIcon(normalizeCircleIcon(circle.icon));
      if (circle.callerRole) {
        setMyRole((circle.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
      }
      if (circle.members) {
        const seeded = circle.members
          .filter(Boolean)
          .map((m: any) => ({
            userId: m.userId,
            displayName: m.displayName || m.userId || "Unknown",
            avatarUrl: m.avatarUrl ?? null,
            lat: m.lastLat ?? 0,
            lng: m.lastLng ?? 0,
            batteryLevel: m.batteryLevel ?? null,
            isCharging: m.isCharging ?? false,
            lastSeenAt: m.lastSeenAt || new Date().toISOString(),
            status: m.status,
            sharingPaused: m.sharingPaused === true,
          }));
        circleMemberIdsRef.current = new Set(seeded.map((m: any) => m.userId));
        setMembers(seeded);
        const roleMap: Record<string, string> = {};
        for (const m of circle.members) {
          if (m && m.userId && m.role) roleMap[m.userId] = m.role;
        }
        setRoles(roleMap);
      }
      if (Array.isArray(circle.places)) {
        const mappedPlaces = circle.places
          .filter(
            (p: any) =>
              p &&
              Number.isFinite(Number(p.lat)) &&
              Number.isFinite(Number(p.lng))
          )
          .map((p: any) => ({
            id: p.id,
            name: p.name ?? "Place",
            lat: Number(p.lat),
            lng: Number(p.lng),
            radiusMeters: Number(
              p.radiusMeters ?? APP_CONFIG.defaultPlaceRadiusMeters
            ),
            assignedToAll: p.assignedToAll !== false,
            assignedMemberIds: Array.isArray(p.assignedMemberIds)
              ? (p.assignedMemberIds as string[])
              : [],
          }));
        setPlaces(mappedPlaces);
        if (circle.id) {
          const myCircleEntry = circle.members?.find(
            (m: any) => m && myUserId && m.userId === myUserId
          );
          if (myCircleEntry?.sharingPaused === true) {
            // Do not emit local arrival/departure events for a paused circle.
            void clearLocalGeofenceForCircle(circle.id).catch(() => undefined);
            void syncPlaceCache(circle.id, []).catch(() => undefined);
          } else {
            // Admins/creators can see places they are not assigned to, but local
            // geofencing must only evaluate places assigned to this member.
            const geofencePlaces = mappedPlaces.filter(
              (p: any) =>
                p.assignedToAll ||
                (!!myUserId && p.assignedMemberIds.includes(myUserId))
            );
            void syncPlaceCache(circle.id, geofencePlaces).catch((e) =>
              console.warn("Place cache sync failed:", e instanceof Error ? e.message : e)
            );
          }
        }
      }
    },
    [setMembers, setMyRole, setRoles, myUserId]
  );

  // --- Place geofence circles and pins ---
  const handlePlacePress = useCallback((place: MapPlace) => {
    clearEventFocus(false);
    setMapFilter("both");
    setFilterMenuOpen(false);
    setSelectedPlaceId(place.id);
    setSelectedMember(null);
    setPlaceEventsReloadKey((k) => k + 1);
    setActivePanel("place-events");

    const deltaLat = place.radiusMeters / 111_320;
    const deltaLng =
      deltaLat / Math.max(Math.cos((place.lat * Math.PI) / 180), 0.2);
    cameraRef.current?.fitBounds(
      [
        place.lng - deltaLng,
        place.lat - deltaLat,
        place.lng + deltaLng,
        place.lat + deltaLat,
      ],
      {
        padding: { top: 100, bottom: 300, left: 40, right: 40 },
        duration: 700,
      }
    );
  }, [clearEventFocus]);

  const eventFocusTheme = useMemo(
    () =>
      eventFocus
        ? resolveEventFocusTheme(eventFocus.focus, eventFocus.isSosActive)
        : null,
    [eventFocus]
  );

  const eventPlaceId =
    eventFocus?.resolvedPlaceId ?? eventFocus?.focus.placeId ?? null;
  const activeEventPlace = useMemo(
    () =>
      eventPlaceId && eventFocusTheme?.isPlaceEvent
        ? places.find((place) => place.id === eventPlaceId) ?? null
        : null,
    [eventFocusTheme?.isPlaceEvent, eventPlaceId, places]
  );

  // The layer filter never hides event/SOS content: while an event is focused,
  // both layers remain available and the filter pill is hidden.
  const eventFocusActive = eventFocus !== null;
  const showPlacesOnMap = eventFocusActive || mapFilter !== "people";
  const showPeopleOnMap = eventFocusActive || mapFilter !== "places";

  // Keep marker layers mounted through their exit and drive all pins from one
  // shared progress value per layer (fade + slight settle, no camera change).
  const peopleLayer = useMapLayerPresence(showPeopleOnMap);
  const placesLayer = useMapLayerPresence(showPlacesOnMap);

  const activeSelectedPlaceId =
    showPlacesOnMap &&
    selectedPlaceId &&
    places.some((place) => place.id === selectedPlaceId)
      ? selectedPlaceId
      : null;
  const activeSelectedPlace = activeSelectedPlaceId
    ? places.find((place) => place.id === activeSelectedPlaceId) ?? null
    : null;

  const placeCircleAccent =
    activeEventPlace && activeSelectedPlaceId === activeEventPlace.id
      ? eventFocusTheme?.color ?? null
      : null;
  const placeMarkerSoftBg =
    activeEventPlace && activeSelectedPlaceId === activeEventPlace.id
      ? eventFocusTheme?.softBg ?? null
      : null;
  const placeMarkerIconOverride =
    activeEventPlace &&
    activeSelectedPlaceId === activeEventPlace.id &&
    eventFocusTheme?.isPlaceEvent &&
    (eventFocusTheme.icon === "enter-outline" ||
      eventFocusTheme.icon === "exit-outline")
      ? eventFocusTheme.icon
      : null;
  const placeMarkerPrefix =
    activeEventPlace && activeSelectedPlaceId === activeEventPlace.id
      ? eventFocusTheme?.badgeLabel ?? null
      : null;

  const placeCircles = showPlacesOnMap ? (
    <PlaceCircles
      places={places}
      selectedPlaceId={activeSelectedPlaceId}
      accentColor={placeCircleAccent}
      dashed={Boolean(placeCircleAccent)}
    />
  ) : null;
  const placeMarkers = placesLayer.mounted ? (
    <PlaceMarkers
      places={places}
      selectedPlaceId={activeSelectedPlaceId}
      accentColor={placeCircleAccent}
      accentSoftBg={placeMarkerSoftBg}
      iconOverride={placeMarkerIconOverride}
      selectedLabelPrefix={placeMarkerPrefix}
      visibility={placesLayer.progress}
      interactive={placesLayer.interactive}
      onPlacePress={handlePlacePress}
    />
  ) : null;

  // --- My marker: skip it when our own member pin already marks us ---
  const showMyDot = location != null && !(myUserId && members[myUserId]);
  const myDotDimmed = Boolean(eventFocus && eventFocus.focus.userId !== myUserId);
  const myMarker =
    peopleLayer.mounted && showMyDot && location ? (
      <MyLocationMarker
        lng={location.coords.longitude}
        lat={location.coords.latitude}
        dimmed={myDotDimmed}
        visibility={peopleLayer.progress}
        interactive={peopleLayer.interactive}
      />
    ) : null;

  // --- Member markers (<44dp grouping + animated ring fan-out) ---
  // Selected member and active SOS alerts are never merged into groups and draw on top.
  const renderableMembers = useMemo(
    () =>
      Object.values(members).filter(
        (m: any) => m && m.lat != null && m.lat !== 0 && m.lng != null && m.lng !== 0
      ),
    [members]
  );

  const sosAlertUserId = sosAlert?.userId ?? null;
  const eventFocusUserId = eventFocus?.focus.userId ?? null;
  const excludeFromGrouping = useMemo(() => {
    const ids = new Set<string>();
    if (selectedMember) ids.add(selectedMember);
    if (sosAlertUserId) ids.add(sosAlertUserId);
    if (eventFocusUserId) ids.add(eventFocusUserId);
    return ids;
  }, [eventFocusUserId, selectedMember, sosAlertUserId]);

  const closingMemberIdRef = useRef<string | null>(null);

  const cancelPendingMemberDeselect = useCallback(() => {
    closingMemberIdRef.current = null;
  }, []);

  const handleMemberSheetClosed = useCallback(() => {
    const closingId = closingMemberIdRef.current;
    closingMemberIdRef.current = null;
    if (!closingId) return;
    setSelectedMember((curr) => (curr === closingId ? null : curr));
  }, []);

  const clearSelectedMember = useCallback(() => {
    cancelPendingMemberDeselect();
    setSelectedMember(null);
    setActivePanel((prev) => (prev === "member" ? null : prev));
  }, [cancelPendingMemberDeselect]);

  const closeMemberSheet = useCallback(() => {
    cancelPendingMemberDeselect();
    closingMemberIdRef.current = selectedMember;
    setActivePanel(null);
  }, [cancelPendingMemberDeselect, selectedMember]);

  const handleSelectMemberFromFan = useCallback((userId: string) => {
    clearEventFocus();
    setMapFilter("both");
    setFilterMenuOpen(false);
    cancelPendingMemberDeselect();
    setSelectedPlaceId(null);
    setSelectedMember(userId);
    setActivePanel("member");
  }, [cancelPendingMemberDeselect, clearEventFocus]);

  const mapSafeInsets = useMemo(
    () => ({
      top: 76,
      right: 16,
      bottom: insets.bottom + 88,
      left: 16,
    }),
    [insets.bottom],
  );

  const {
    singles: groupedSingles,
    clusters: memberClusters,
    activeFan,
    reduceMotion: fanReduceMotion,
    handleClusterPress,
    handleSelectFromFan,
    dismissFan,
    handleCloseAnimationEnd,
    onRegionWillChange: onFanRegionWillChange,
    onRegionIsChanging: onFanRegionIsChanging,
    onRegionDidChange: onFanRegionDidChange,
  } = useClusterFanController({
    mapRef,
    cameraRef,
    mapReady,
    // Keep clustering warm while the people layer is filtered out so it can
    // fade back in immediately with the current viewport's grouping. Hidden
    // pins are removed from the tree and cannot be interacted with.
    enabled: true,
    members: renderableMembers,
    excludeUserIds: excludeFromGrouping,
    windowWidth,
    windowHeight: Math.max(0, windowHeight - insets.top),
    safeInsets: mapSafeInsets,
    onSelectMember: handleSelectMemberFromFan,
  });

  const handleMapFilterChange = useCallback(
    (next: MapVisibilityFilter) => {
      setFilterMenuOpen(false);
      if (next === mapFilter) return;
      if (next === "places") {
        // People will be hidden: drop any member-specific map UI.
        dismissFan();
        clearSelectedMember();
      } else if (next === "people") {
        // Places will be hidden: drop the selected place and its sheet.
        dismissFan();
        if (selectedPlaceId) {
          setSelectedPlaceId(null);
          setActivePanel((prev) => (prev === "place-events" ? null : prev));
        }
      }
      setStylePickerOpen(false);
      setMapFilter(next);
    },
    [clearSelectedMember, dismissFan, mapFilter, selectedPlaceId]
  );

  const handleFilterMenuOpenChange = useCallback((open: boolean) => {
    setFilterMenuOpen(open);
    if (open) {
      setStylePickerOpen(false);
      setActivePanel((prev) => (prev === "circle-menu" ? null : prev));
    }
  }, []);

  // Outside taps are captured by a transparent layer while any map popover
  // is open. Only close the circle menu when it is the active panel so open
  // sheets are never dismissed by this helper.
  const dismissPopovers = useCallback(() => {
    setFilterMenuOpen(false);
    setStylePickerOpen(false);
    setActivePanel((prev) => (prev === "circle-menu" ? null : prev));
  }, []);

  const circleMenuOpen = activePanel === "circle-menu";
  const filterMenuVisible =
    filterMenuOpen && activePanel === null && !eventFocus;
  const styleMenuVisible =
    stylePickerOpen && activePanel === null && !eventFocus;
  const hasOpenPopover = circleMenuOpen || filterMenuVisible || styleMenuVisible;

  const resolveMemberProfile = useCallback(
    (member: any) => {
      const isMe = member.userId === authUserId && authStatus === "ready";
      return {
        ...member,
        displayName: (isMe && myDisplayName) || member.displayName,
        avatarUrl: isMe ? myAvatarUrl : (member.avatarUrl ?? null),
      };
    },
    [authUserId, authStatus, myAvatarUrl, myDisplayName]
  );

  const clusterMarkers = peopleLayer.mounted
    ? memberClusters.map((cluster) => (
        <MemberClusterPin
          key={cluster.id}
          id={cluster.id}
          lat={cluster.centerLngLat[1]}
          lng={cluster.centerLngLat[0]}
          dimmed={Boolean(eventFocus)}
          visibility={peopleLayer.progress}
          interactive={peopleLayer.interactive}
          members={cluster.members.map((m) => {
            const resolved = resolveMemberProfile(m.member);
            return {
              userId: m.userId,
              displayName: resolved.displayName,
              avatarUrl: resolved.avatarUrl,
            };
          })}
          onPress={() => {
            setMapFilter("both");
            setFilterMenuOpen(false);
            clearEventFocus();
            handleClusterPress(cluster);
          }}
        />
      ))
    : null;

  const memberMarkers = peopleLayer.mounted
    ? groupedSingles.map((member: any) => {
        const isSelected = selectedMember === member.userId;
        const isUrgent = sosAlertUserId === member.userId;
        const isDimmed = Boolean(
          eventFocus && member.userId !== eventFocusUserId
        );
        const hideLabelNearFocusedPlace = Boolean(
          eventFocusTheme?.isPlaceEvent &&
            activeEventPlace &&
            member.userId === eventFocusUserId &&
            haversineMeters(
              member.lat,
              member.lng,
              activeEventPlace.lat,
              activeEventPlace.lng
            ) <= 220
        );
        const resolved = resolveMemberProfile(member);
        return (
          <MemberPin
            key={member.userId}
            userId={member.userId}
            lat={member.lat}
            lng={member.lng}
            initials={(resolved.displayName ?? member.userId ?? "?")
              .charAt(0)
              .toUpperCase()}
            displayName={resolved.displayName}
            avatarUrl={resolved.avatarUrl}
            batteryLevel={member.batteryLevel}
            isCharging={member.isCharging}
            lastSeenAt={member.lastSeenAt}
            status={member.status}
            sharingPaused={member.sharingPaused === true}
            isSelected={isSelected}
            isUrgent={isUrgent}
            dimmed={isDimmed}
            showLabel={!hideLabelNearFocusedPlace}
            mapRef={mapRef}
            visibility={peopleLayer.progress}
            interactive={peopleLayer.interactive}
            onPress={() => {
              setMapFilter("both");
              setFilterMenuOpen(false);
              clearEventFocus();
              dismissFan();
              setSelectedPlaceId(null);
              if (selectedMember === member.userId) {
                clearSelectedMember();
                return;
              }
              cancelPendingMemberDeselect();
              setSelectedMember(member.userId);
              setActivePanel("member");
            }}
          />
        );
      })
    : null;

  // --- Selected member radius circle (GeoJSON layer) ---
  const selectedMemberData = showPeopleOnMap
    ? membersArray.find((m: any) => m.userId === selectedMember)
    : undefined;

  const calloutLngLat: [number, number] | null = selectedMemberData
    ? [selectedMemberData.lng, selectedMemberData.lat]
    : null;
  const calloutPinOffset = { x: 0, y: 0 };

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

  const clearLocationSettingsBlock = useCallback(() => {
    const previousReason = locationBlockReasonRef.current;
    locationSettingsRequiredRef.current = false;
    setLocationSettingsRequired(false);
    locationBlockReasonRef.current = null;
    setLocationBlockReason(null);
    if (previousReason) {
      void cancelLocationBlockedNotification(previousReason);
    }
  }, []);

  const blockForLocationSettings = useCallback(
    (reason: LocationBlockReason = "services") => {
      const previousReason = locationBlockReasonRef.current;
      locationBlockReasonRef.current = reason;
      setLocationBlockReason(reason);
      // One sticky shade notification per reason, synced on transitions only
      // (the poll/refresh paths call this repeatedly with the same reason).
      if (previousReason !== reason) {
        if (previousReason) {
          void cancelLocationBlockedNotification(previousReason);
        }
        void postLocationBlockedNotification(reason);
      }
      // Never stack the blocking modal over the permissions checklist.
      setShowChecklistSheet(false);
      if (reason === "background") {
        // Foreground location still works: release any foreground block from
        // a previous reason so the watcher keeps running underneath the
        // modal; only background sharing is blocked.
        locationSettingsRequiredRef.current = false;
        setLocationSettingsRequired(false);
        return;
      }
      locationSettingsRequiredRef.current = true;
      setLocationSettingsRequired(true);
      setLocation(null);
      hasLocationRef.current = false;
      centeredOnce.current = false;
    },
    []
  );

  // Single source of truth for foreground permission, the reminder banner,
  // and the foreground watcher. Every caller awaits this instead of reading
  // the pre-refresh Zustand snapshot.
  const refreshPermissionState = useCallback(async (): Promise<PermissionState | null> => {
    const permissionStore = usePermissionStore.getState();
    await permissionStore.refresh();
    const state = usePermissionStore.getState().state;
    if (!state) return null;

    const foregroundDenied = state.locationForeground !== "granted";
    permissionDeniedRef.current = foregroundDenied;
    if (!mountedRef.current) return state;

    setPermissionDenied(foregroundDenied);
    setPermissionChecked(true);
    setPermissionState(state);
    // The blocking modal only takes over after first-run setup; before that
    // PermissionSetup owns asking.
    const setupDone = usePermissionStore.getState().setupDone;

    if (foregroundDenied) {
      // Drop a stale fix and stop treating the map as actively locating.
      setLocation(null);
      hasLocationRef.current = false;
      centeredOnce.current = false;
      setLocatingStage(null);
      if (setupDone && state.locationForeground === "denied") {
        // Permission revoked for this app in system Settings: re-ask via the
        // blocking modal instead of silently leaving the map unlocated.
        blockForLocationSettings("permission");
      } else {
        clearLocationSettingsBlock();
      }
    } else {
      try {
        const status = await Location.getProviderStatusAsync();
        if (mountedRef.current) {
          setProviderStatus(status);
          const reason = locationBlockReasonFor({
            foregroundStatus: state.locationForeground,
            backgroundStatus: state.locationBackground,
            providerStatus: status,
          });
          if (setupDone && reason) {
            // Device services turned off, or background location revoked
            // while away: block until fixed (reason chains on re-check).
            blockForLocationSettings(reason);
          } else if (!reason) {
            // Returning from system Settings with everything enabled clears
            // the blocked state and restarts tracking.
            clearLocationSettingsBlock();
          }
        }
      } catch {
        // Non-fatal; the locating chip falls back to generic wording.
      }
    }

    if (!mountedRef.current) return state;
    if (!usePermissionStore.getState().setupDone) return state;

    const missing = missingPermissionKeys(state);
    setMissingKeys(missing);

    if (Platform.OS === "android") {
      if (locationBlockReasonRef.current) {
        // The reason-specific sticky notification replaces the generic one.
        await cancelPermissionReminderNotification();
      } else if (missing.length > 0) {
        await postPermissionReminderNotification(missing.length);
      } else {
        await cancelPermissionReminderNotification();
      }
    }
    return state;
  }, [blockForLocationSettings, clearLocationSettingsBlock]);

  const handlePermissionsChanged = useCallback(async (): Promise<boolean> => {
    const state = await refreshPermissionState();
    if (!state) return false;
    return missingPermissionKeys(state).length === 0;
  }, [refreshPermissionState]);

  // --- AppState lifecycle: background -> abort SSE, active -> reconnect ---
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      setAppState(nextAppState);
      if (nextAppState === "active") {
        void refreshPermissionState();
      }
    });
    return () => subscription.remove();
  }, [refreshPermissionState]);

  // Re-check block reasons while the map is foregrounded. Turning device
  // Location off/on from the quick-settings shade does not background the
  // app, so neither AppState nor the watcher notices; this lightweight poll
  // (permission + provider status only) catches both directions and applies
  // the block only on transitions.
  useEffect(() => {
    if (
      !bootComplete ||
      !permissionSetupDone ||
      !permissionChecked ||
      appState !== "active"
    ) {
      return undefined;
    }
    let cancelled = false;
    let lastProviderSignature = "";

    const check = async () => {
      try {
        const [fg, bg, provider] = await Promise.all([
          Location.getForegroundPermissionsAsync(),
          Location.getBackgroundPermissionsAsync().catch(() => null),
          Platform.OS === "android"
            ? Location.getProviderStatusAsync().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled || !mountedRef.current) return;

        if (provider) {
          const signature = `${provider.locationServicesEnabled}|${provider.networkAvailable}|${provider.gpsAvailable}`;
          if (signature !== lastProviderSignature) {
            lastProviderSignature = signature;
            setProviderStatus(provider);
          }
        }

        const reason = locationBlockReasonFor({
          foregroundStatus: fg.status,
          backgroundStatus: bg?.status ?? null,
          providerStatus: provider,
        });
        if (reason !== locationBlockReasonRef.current) {
          if (reason) {
            blockForLocationSettings(reason);
          } else {
            clearLocationSettingsBlock();
          }
        }
      } catch {
        // Non-fatal; the next tick (and the AppState refresh) re-check.
      }
    };

    void check();
    const timer = setInterval(() => {
      void check();
    }, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    appState,
    blockForLocationSettings,
    bootComplete,
    clearLocationSettingsBlock,
    permissionChecked,
    permissionSetupDone,
  ]);

  // Keep the native provider-changed receiver armed only while alerts are
  // wanted (setup done, sharing not intentionally paused). MapScreen mounts
  // only when signed in, so unmount (sign-out) disarms it via the cleanup.
  useEffect(() => {
    const alertsWanted = permissionSetupDone && !sharingPaused;
    setLocationAlertsEnabled(alertsWanted);
    if (!alertsWanted) {
      void cancelLocationBlockedNotification();
    }
  }, [permissionSetupDone, sharingPaused]);
  useEffect(
    () => () => {
      setLocationAlertsEnabled(false);
      void cancelLocationBlockedNotification();
    },
    []
  );

  const recenter = useCallback(() => {
    if (!location) return;
    clearEventFocus();
    dismissFan();
    setSelectedPlaceId(null);
    clearSelectedMember();
    setActivePanel(null);
    focusCamera(location.coords.latitude, location.coords.longitude, APP_CONFIG.defaultMapZoom, false);
  }, [clearEventFocus, clearSelectedMember, dismissFan, focusCamera, location]);

  const openPermissionChecklist = useCallback(() => {
    setShowChecklistSheet(true);
  }, []);

  const closePermissionChecklist = useCallback(() => {
    setShowChecklistSheet(false);
  }, []);

  const handleAllPermissionsGranted = useCallback(() => {
    setShowChecklistSheet(false);
  }, []);

  const handleTurnOnLocationSettings = useCallback(async () => {
    const reason = locationBlockReasonRef.current;
    if (reason === "permission") {
      await requestForegroundLocationOrSettings();
      await refreshPermissionState();
      return;
    }
    if (reason === "background") {
      await requestBackgroundLocationOrSettings();
      await refreshPermissionState();
      return;
    }

    const accepted = await promptForLocationSettings();
    if (!accepted) return;

    let status: Location.LocationProviderStatus | null = null;
    try {
      status = await Location.getProviderStatusAsync();
    } catch {
      // Trust the accepted system dialog when status cannot be read.
    }
    if (status) setProviderStatus(status);
    if (status && !hasLocationSettings(status)) return;
    clearLocationSettingsBlock();
    // Chain: services may now be on while background is still revoked.
    await refreshPermissionState();
  }, [clearLocationSettingsBlock, refreshPermissionState]);

  const handleOpenLocationSettings = useCallback(async () => {
    const reason = locationBlockReasonRef.current;
    if (reason === "permission" || reason === "background") {
      await openPermissionSettings();
      return;
    }
    await openLocationSettings();
  }, []);

  const handleRecenterPress = useCallback(() => {
    setFilterMenuOpen(false);
    if (permissionDenied) {
      openPermissionChecklist();
      return;
    }
    recenter();
  }, [openPermissionChecklist, permissionDenied, recenter]);

  const handleMemberFocus = (userId: string) => {
    const m = membersArray.find((x) => x.userId === userId);
    if (!m) return;
    setMapFilter("both");
    dismissFan();
    cancelPendingMemberDeselect();
    setActivePanel(null);
    setSelectedPlaceId(null);
    if (selectedMember === userId) {
      focusCamera(m.lat, m.lng);
      return;
    }
    setSelectedMember(userId);
  };

  // --- Retry loop: keep trying a fresh GPS fix every 20 s (10 s timeout per
  //     attempt) until we get one, permission is revoked, or the screen
  //     unmounts. Self-heals when the mock provider is stale or GPS warms up. ---
  const retryInitialLocation = useCallback(async () => {
    if (
      isRetryingRef.current ||
      !mountedRef.current ||
      hasLocationRef.current ||
      permissionDeniedRef.current ||
      locationSettingsRequiredRef.current
    ) {
      return;
    }
    isRetryingRef.current = true;

    while (
      mountedRef.current &&
      !hasLocationRef.current &&
      !permissionDeniedRef.current &&
      !locationSettingsRequiredRef.current
    ) {
      try {
        const loc = await Promise.race([
          Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
            mayShowUserSettingsDialog: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("location timeout")), 10000)
          ),
        ]);
        if (
          mountedRef.current &&
          loc &&
          !permissionDeniedRef.current &&
          !locationSettingsRequiredRef.current
        ) {
          setLocation(loc);
          hasLocationRef.current = true;
          break;
        }
      } catch {
        // Ignore individual failures , the loop keeps retrying.
      }

      if (
        mountedRef.current &&
        !hasLocationRef.current &&
        !permissionDeniedRef.current &&
        !locationSettingsRequiredRef.current
      ) {
        await new Promise<void>((resolve) => setTimeout(() => resolve(), 20000));
      }
    }

    isRetryingRef.current = false;
  }, []);

  const handleLocatingPress = useCallback(() => {
    if (locatingStage === "gpsOff" || locationSettingsRequired) {
      if (Platform.OS === "android") {
        blockForLocationSettings("services");
      } else {
        Linking.openSettings();
      }
    } else if (locatingStage === "stalled") {
      void retryInitialLocation();
    }
  }, [
    blockForLocationSettings,
    locatingStage,
    locationSettingsRequired,
    retryInitialLocation,
  ]);

  // Start/restart the foreground watcher whenever permission is granted, and
  // tear it down when permission is revoked or Location Accuracy is declined.
  // Never register two subscriptions and never let Expo show a hidden prompt.
  useEffect(() => {
    if (
      !bootComplete ||
      !permissionSetupDone ||
      !permissionChecked ||
      permissionDenied ||
      locationSettingsRequired
    ) {
      return undefined;
    }
    let cancelled = false;

    async function startTracking() {
      if (Platform.OS === "android") {
        let status: Location.LocationProviderStatus | null = null;
        try {
          status = await Location.getProviderStatusAsync();
        } catch {
          // Non-fatal; continue with the request if status is unavailable.
        }
        if (cancelled) return;
        if (status) setProviderStatus(status);

        // Android's "Location Accuracy" prompt is shown explicitly so that
        // "No, thanks" rejects and opens our own modal instead of failing
        // silently inside watchPositionAsync.
        if (status && !hasLocationSettings(status)) {
          const accepted = await promptForLocationSettings();
          if (cancelled) return;
          if (!accepted) {
            blockForLocationSettings("services");
            return;
          }

          try {
            const updated = await Location.getProviderStatusAsync();
            if (cancelled) return;
            if (updated) setProviderStatus(updated);
            if (updated && !hasLocationSettings(updated)) {
              blockForLocationSettings("services");
              return;
            }
          } catch {
            // Settings dialog accepted; continue with the request.
          }
        }
      }
      if (cancelled) return;

      if (watchRef.current) return;
      try {
        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: WATCH_DISTANCE_INTERVAL,
            timeInterval: WATCH_TIME_INTERVAL,
            mayShowUserSettingsDialog: false,
          },
          (next) => {
            if (!cancelled && mountedRef.current && next) {
              setLocation(next);
              hasLocationRef.current = true;
            }
          }
        );
        if (cancelled) {
          sub.remove();
          return;
        }
        watchRef.current = sub;
      } catch {
        // Non-fatal; last-known fix / retry loop below still run.
      }
      if (cancelled) return;

      try {
        const status = await Location.getProviderStatusAsync();
        if (!cancelled) setProviderStatus(status);
      } catch {
        // Non-fatal , the locating chip falls back to generic wording.
      }
      if (cancelled) return;

      try {
        const last = await Location.getLastKnownPositionAsync({
          maxAge: 24 * 60 * 60 * 1000,
          requiredAccuracy: 100,
        });
        if (!cancelled && mountedRef.current && last) {
          setLocation(last);
          hasLocationRef.current = true;
        }
      } catch {
        // Ignore , retry loop below is the fallback.
      }

      if (
        !cancelled &&
        mountedRef.current &&
        !hasLocationRef.current &&
        !locationSettingsRequiredRef.current
      ) {
        void retryInitialLocation();
      }
    }

    void startTracking();
    return () => {
      cancelled = true;
      watchRef.current?.remove();
      watchRef.current = null;
    };
  }, [
    blockForLocationSettings,
    bootComplete,
    locationSettingsRequired,
    permissionChecked,
    permissionDenied,
    permissionSetupDone,
    retryInitialLocation,
  ]);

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
          if (isCircleAccessLostError(err)) {
            try {
              const mine = await getMyCircles();
              const stillMember = mine.some((c) => c.id === savedCircleId);
              if (!stillMember && mounted) {
                await clearCircleClientCaches(savedCircleId, {
                  clearActiveStores: true,
                });
                const next = mine[0] ?? null;
                await setCircleId(next?.id ?? null).catch(() => undefined);
                useAuthStore.getState().setActiveCircleId(next?.id ?? null);
                setCircleIdState(next?.id ?? null);
                setCircleNameState(next?.name ?? null);
                setCircleIcon(next?.icon ?? DEFAULT_CIRCLE_ICON);
                setPlaces([]);
                setRoles({});
                setMyRole(null);
                setCircleError(null);
                if (next) {
                  const fallbackCircle = await apiGetCircle(next.id).catch(() => null);
                  if (fallbackCircle && mounted) applyCircle(fallbackCircle);
                }
              } else if (mounted) {
                setCircleError(
                  formatUserFacingError(err, "Couldn't load your circle. Please try again.")
                );
              }
            } catch {
              if (mounted) {
                setCircleError(
                  formatUserFacingError(err, "Couldn't load your circle. Please try again.")
                );
              }
            }
          } else if (mounted) {
            setCircleError(
              formatUserFacingError(err, "Couldn't load your circle. Please try again.")
            );
          }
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
          if (
            !paused &&
            bg.status === "granted" &&
            useAppBootStore.getState().bootComplete
          ) {
            await startBackgroundSharing();
          }
        } catch (e) {
          console.warn("Background location unavailable:", e);
        }
      })();

      // Foreground permission, the reminder banner, and the watcher all share
      // one refresh path so they cannot disagree after init.
      const permissionState = await refreshPermissionState().catch(() => null);
      if (!mounted) return;
      if (!permissionState) {
        permissionDeniedRef.current = true;
        setPermissionDenied(true);
        setPermissionChecked(true);
      }

      // Flush due offline points + queued place events (non-fatal so a failure
      // never blocks boot).
      if (!(await getSharingPaused().catch(() => false))) {
        await flushPendingLocations(userId).catch(() => undefined);
        await flushPlaceEvents(userId).catch(() => undefined);
      }

      // Realtime is owned entirely by the appState effect below , subscribed
      // only while foregrounded, removed in background.
    }

    init().catch((e) => console.warn("Map init failed:", e instanceof Error ? e.message : e));

    return () => {
      mounted = false;
    };
  }, [setMember, setMembers, refreshPermissionState]);

  // --- Center camera on first GPS fix after map loads ---
  useEffect(() => {
    if (!mapReady || centeredOnce.current || !location) return;
    // Ease the first centering instead of snapping after the splash lifts.
    cameraRef.current?.flyTo({
      center: [location.coords.longitude, location.coords.latitude],
      zoom: APP_CONFIG.defaultMapZoom,
      pitch: mapPitch,
      duration: 520,
      easing: "ease",
    });
    centeredOnce.current = true;
  }, [mapReady, location, mapPitch]);

  // --- Fly camera to the selected member when selection changes ---
  // Reads the live store and stable camera helper here (outside render), so
  // the effect only re-runs when the selected member actually changes.
  useEffect(() => {
    if (!selectedMember || !cameraRef.current) return;
    const m = Object.values(useLocationStore.getState().members).find(
      (x: any) => x?.userId === selectedMember
    ) as { lat: number; lng: number } | undefined;
    if (!m) return;
    focusCamera(m.lat, m.lng);
  }, [focusCamera, selectedMember]);

  // --- "Getting your location…" chip immediately, escalate after 20 s ---
  useEffect(() => {
    const update = () => {
      if (!permissionChecked || permissionDenied) {
        setLocatingStage(null);
        return;
      }
      if (locationSettingsRequired || !hasLocationSettings(providerStatus)) {
        setLocatingStage("gpsOff");
        return;
      }
      if (location) {
        setLocatingStage(null);
        return;
      }
      // Immediate feedback so the user knows we're trying to get a fix.
      setLocatingStage("initial");
    };
    update();

    const t = setTimeout(() => {
      if (
        !location &&
        !permissionDeniedRef.current &&
        !locationSettingsRequiredRef.current
      ) {
        setLocatingStage("stalled");
      }
    }, 20000);
    return () => clearTimeout(t);
  }, [
    location,
    locationSettingsRequired,
    permissionChecked,
    permissionDenied,
    providerStatus,
  ]);

  const clearActiveCircleUi = useCallback(() => {
    setCircleIdState(null);
    setCircleNameState(null);
    setCircleIcon(DEFAULT_CIRCLE_ICON);
    setMyRole(null);
    setRoles({});
    setPlaces([]);
    setSelectedPlaceId(null);
    setSelectedMember(null);
    setActivePanel(null);
    setCircleError(null);
    setPlaceEventBanner(null);
    circleMemberIdsRef.current = new Set();
    stopSosAlarm();
    setSosAlert(null);
    setMyActiveSos(null);
    setSosMutedBanner(null);
    clearEventFocus();
    useLocationStore.getState().clear();
    usePlacesStore.getState().setPlaces([]);
  }, [clearEventFocus]);

  const recoverFromLostCircleAccess = useCallback(
    async (lostCircleId: string): Promise<boolean> => {
      let mine: Awaited<ReturnType<typeof getMyCircles>>;
      try {
        mine = await getMyCircles();
      } catch {
        // Offline or transient failure: never wipe cached circle data.
        return false;
      }
      if (mine.some((c) => c.id === lostCircleId)) {
        return false;
      }

      await clearCircleClientCaches(lostCircleId, { clearActiveStores: true });
      const next = mine[0] ?? null;
      await setCircleId(next?.id ?? null).catch(() => undefined);
      useAuthStore.getState().setActiveCircleId(next?.id ?? null);
      if (!mountedRef.current) return true;

      clearActiveCircleUi();
      if (next) {
        setCircleIdState(next.id);
        setCircleNameState(next.name);
        setCircleIcon(next.icon);
        const fallbackCircle = await apiGetCircle(next.id).catch(() => null);
        if (fallbackCircle && mountedRef.current) {
          applyCircle(fallbackCircle);
        }
      }
      return true;
    },
    [applyCircle, clearActiveCircleUi]
  );

  const reloadCircle = useCallback(async () => {
    if (!circleId || !myUserId) return;
    setCircleError(null);
    try {
      const circle = await apiGetCircle(circleId);
      if (circle) {
        applyCircle(circle);
      }
    } catch (err) {
      if (isCircleAccessLostError(err)) {
        const recovered = await recoverFromLostCircleAccess(circleId);
        if (recovered) return;
      }
      setCircleError(
        formatUserFacingError(err, "Couldn't load your circle. Please try again.")
      );
    }
  }, [circleId, myUserId, applyCircle, recoverFromLostCircleAccess]);

  // Auto-reload the circle when connectivity flips from offline back to online.
  useEffect(() => {
    if (reconnectSeq === lastReconnectSeqRef.current) return;
    lastReconnectSeqRef.current = reconnectSeq;
    if (circleId && myUserId) {
      setTimeout(() => void reloadCircle(), 0);
    }
  }, [reconnectSeq, circleId, myUserId, reloadCircle]);

  // --- Resync circle snapshot when app comes to foreground ---
  // Realtime only delivers events after it connects. On foreground we
  // refetch the server snapshot so any updates missed while backgrounded
  // are shown immediately.
  useEffect(() => {
    if (!bootComplete || appState !== "active" || !circleId || !myUserId) return;
    // Defer so setState isn't called synchronously inside the effect body.
    setTimeout(() => void reloadCircle(), 0);
    void syncPendingSharingState().catch(() => false);
    void flushPlaceEvents(myUserId).catch(() => undefined);

    // Apply any sampling-mode change detected while backgrounded. Android
    // rejects starting the location foreground service from the background,
    // so profile switches are reconciled only once the app is active again.
    void (async () => {
      const paused = await getSharingPaused().catch(() => false);
      const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
      if (!paused && bg?.status === "granted") {
        await startBackgroundSharing().catch(() => undefined);
      }
    })();
  }, [appState, bootComplete, circleId, myUserId, reloadCircle]);

  const handleResumeSharing = useCallback(async () => {
    setSharingPaused(false);
    if (myUserId) setMemberSharingPaused(myUserId, false);
    void applySharingPaused(false, myUserId).catch(() => false);
  }, [myUserId, setMemberSharingPaused]);

  // Refresh pause/permission state whenever the map regains focus
  // (e.g. returning from Circle Settings or system Settings).
  useFocusEffect(
    useCallback(() => {
      // Opening/focusing the map (e.g. from the SOS notification) acknowledges
      // and silences any native SOS alarm that is still ringing.
      stopSosAlarm();
      let cancelled = false;
      (async () => {
        void syncPendingSharingState().catch(() => false);
        const paused = await getSharingPaused().catch(() => false);
        if (!cancelled) setSharingPaused(paused);
      })();
      return () => {
        cancelled = true;
      };
    }, [])
  );

  const applyMapFocus = useCallback(
    (
      focusTarget: PendingMapFocus | null,
      latest: any | null,
      activeCircleId: string | null
    ) => {
      if (!focusTarget) {
        if (latest) {
          setCircleIdState(latest.id);
          applyCircle(latest);
        }
        return;
      }

      const isSosFocus =
        focusTarget.kind === "sos" || focusTarget.kind === "sos_cancel";
      if (isSosFocus) {
        // Tapping an SOS notification/alert acknowledges it; reveal the map
        // instead of leaving the full-screen alert covering the location.
        stopSosAlarm();
        setSosAlert((current) => {
          if (!current) return current;
          const sameEvent =
            !!focusTarget.eventId && current.eventId === focusTarget.eventId;
          const sameUser =
            !!focusTarget.userId && current.userId === focusTarget.userId;
          return sameEvent || sameUser ? null : current;
        });
        setSosMutedBanner((current) => {
          if (!current) return current;
          const sameEvent =
            !!focusTarget.eventId && current.eventId === focusTarget.eventId;
          const sameUser =
            !!focusTarget.userId && current.userId === focusTarget.userId;
          return sameEvent || sameUser ? null : current;
        });
        lastSosRef.current = {
          eventId: focusTarget.eventId ?? null,
          userId: focusTarget.userId ?? "",
          receivedAt: Date.now(),
        };
      }

      if (latest) {
        if (focusTarget.circleId && focusTarget.circleId !== activeCircleId) {
          void setCircleId(latest.id).catch(() => undefined);
        }
        setCircleIdState(latest.id);
        applyCircle(latest);
      }

      // Rich notification focus opens temporary Event Focus mode instead of the
      // plain live MemberSheet so users see exactly what happened and where.
      if (isNotificationEventFocus(focusTarget)) {
        dismissFan();
        cancelPendingMemberDeselect();
        setFilterMenuOpen(false);
        setSelectedMember(null);
        setActivePanel(null);
        const focusId = ++eventFocusSeqRef.current;
        lastFramedEventKeyRef.current = null;
        const initialCoords = extractFocusCoords(focusTarget.lat, focusTarget.lng);
        const initialLat = initialCoords ? initialCoords.lat : null;
        const initialLng = initialCoords ? initialCoords.lng : null;
        const kind = focusTarget.kind?.toLowerCase();
        const matchesLiveSos =
          kind === "sos" &&
          Boolean(focusTarget.eventId) &&
          (sosAlert?.eventId === focusTarget.eventId ||
            myActiveSos?.id === focusTarget.eventId);
        // Avoid flashing red for past SOS alerts: wait for getSosEventById unless
        // this exact event is already known to be actively ringing locally.
        const initialSosActive =
          kind === "sos"
            ? matchesLiveSos
              ? true
              : null
            : kind === "sos_cancel"
              ? false
              : null;

        setSelectedPlaceId(
          kind === "place_event" ? focusTarget.placeId ?? null : null
        );
        setEventFocus({
          id: focusId,
          focus: focusTarget,
          resolvedLat: initialLat,
          resolvedLng: initialLng,
          resolvedPlaceId: focusTarget.placeId ?? null,
          isSosActive: initialSosActive,
          sosCancelledAt: null,
          viewMode: "event",
        });

        try {
          if (initialSosActive === true) {
            Vibration.vibrate([0, 60, 40, 60]);
          } else {
            Vibration.vibrate(15);
          }
        } catch {
          // Vibration is best-effort only.
        }

        if ((kind === "sos" || kind === "sos_cancel") && focusTarget.eventId) {
          void getSosEventById(focusTarget.eventId)
            .then((detail) => {
              if (!detail || !mountedRef.current || eventFocusSeqRef.current !== focusId) {
                return;
              }
              setEventFocus((current) => {
                if (!current || current.id !== focusId) return current;
                return {
                  ...current,
                  resolvedLat: detail.lat,
                  resolvedLng: detail.lng,
                  resolvedPlaceId: detail.placeId ?? current.resolvedPlaceId,
                  isSosActive: detail.cancelledAt === null,
                  sosCancelledAt: detail.cancelledAt,
                };
              });
            })
            .catch(() => undefined);
        }
        return;
      }

      if (!latest) return;
      clearEventFocus();
      setMapFilter("both");
      setFilterMenuOpen(false);
      setSelectedPlaceId(null);

      const matched = focusTarget.userId
        ? latest.members?.find((m: any) => m.userId === focusTarget.userId)
        : null;
      if (matched) {
        setSelectedMember(matched.userId);
        setActivePanel("member");
      } else if (
        focusTarget.lat != null &&
        focusTarget.lng != null &&
        Number.isFinite(focusTarget.lat) &&
        Number.isFinite(focusTarget.lng)
      ) {
        setSelectedMember(null);
        setActivePanel(null);
        focusCamera(focusTarget.lat, focusTarget.lng, 16);
      } else {
        setActivePanel(null);
      }
    },
    [
      applyCircle,
      cancelPendingMemberDeselect,
      clearEventFocus,
      dismissFan,
      focusCamera,
      myActiveSos?.id,
      sosAlert?.eventId,
    ]
  );

  const handleViewMutedSos = useCallback(() => {
    if (!sosMutedBanner) return;
    const target = sosMutedBanner;
    setSosMutedBanner(null);
    const name = target.displayName || "Someone";
    applyMapFocus(
      {
        kind: "sos",
        eventId: target.eventId,
        userId: target.userId,
        circleId,
        lat: target.lat,
        lng: target.lng,
        title: `SOS from ${name}`,
        body: `${name} needs help. Your SOS alarm is muted right now.`,
        fromInbox: true,
      },
      null,
      circleId
    );
  }, [applyMapFocus, circleId, sosMutedBanner]);

  const focusCircleAndTarget = useCallback(
    async (
      targetCircleId: string,
      currentActiveCircleId: string | null,
      focusTarget: PendingMapFocus | null,
      isCancelled: () => boolean
    ) => {
      const isCrossCircleNotification =
        Boolean(focusTarget?.circleId) &&
        focusTarget?.circleId !== currentActiveCircleId;

      if (isNotificationEventFocus(focusTarget)) {
        if (isCrossCircleNotification) {
          // Verify membership BEFORE rendering payload coordinates or saving
          // targetCircleId so stale notifications from a left circle never
          // expose old data or corrupt the saved active circle.
          let latest: any = null;
          let fetchError: unknown = null;
          try {
            latest = await apiGetCircle(targetCircleId);
          } catch (err) {
            fetchError = err;
          }
          if (isCancelled()) return;
          if (!latest) {
            if (isCircleAccessLostError(fetchError)) {
              await clearCircleClientCaches(targetCircleId, {
                clearActiveStores: false,
              });
              showDialog({
                tone: "default",
                icon: "people-outline",
                title: "Circle unavailable",
                message: "You are no longer a member of this circle.",
                confirmLabel: "OK",
              });
            }
            return;
          }
          await setCircleId(latest.id).catch(() => undefined);
          applyMapFocus(focusTarget, latest, currentActiveCircleId);
          return;
        }

        // Same active circle: show event pin/banner immediately for instant feel.
        applyMapFocus(focusTarget, null, currentActiveCircleId);
        const seqAfterApply = eventFocusSeqRef.current;
        try {
          const latest = await apiGetCircle(targetCircleId);
          if (isCancelled() || !latest || eventFocusSeqRef.current !== seqAfterApply) {
            return;
          }
          setCircleIdState(latest.id);
          applyCircle(latest);
        } catch (err) {
          if (!isCancelled() && isCircleAccessLostError(err)) {
            await recoverFromLostCircleAccess(targetCircleId);
          }
        }
        return;
      }

      const seqBeforeFetch = eventFocusSeqRef.current;
      try {
        const latest = await apiGetCircle(targetCircleId);
        if (isCancelled() || !latest || eventFocusSeqRef.current !== seqBeforeFetch) {
          return;
        }
        applyMapFocus(focusTarget, latest, currentActiveCircleId);
      } catch (err) {
        if (!isCancelled() && isCircleAccessLostError(err)) {
          await clearCircleClientCaches(targetCircleId, {
            clearActiveStores: currentActiveCircleId === targetCircleId,
          });
          if (currentActiveCircleId === targetCircleId) {
            await recoverFromLostCircleAccess(targetCircleId);
          } else {
            showDialog({
              tone: "default",
              icon: "people-outline",
              title: "Circle unavailable",
              message: "You are no longer a member of this circle.",
              confirmLabel: "OK",
            });
          }
        }
      }
    },
    [applyCircle, applyMapFocus, recoverFromLostCircleAccess]
  );

  // Derived visuals & actions for active notification Event Focus mode
  const eventTargetMember = eventFocus?.focus.userId
    ? membersArray.find((m: any) => m.userId === eventFocus.focus.userId) ?? null
    : null;

  const eventSpotCoords = useMemo(() => {
    if (!eventFocus) return null;
    if (eventFocusTheme?.isPlaceEvent && activeEventPlace) {
      return { lat: activeEventPlace.lat, lng: activeEventPlace.lng };
    }
    return extractFocusCoords(eventFocus.resolvedLat, eventFocus.resolvedLng);
  }, [activeEventPlace, eventFocus, eventFocusTheme?.isPlaceEvent]);

  const eventCrossingCoords = useMemo(() => {
    if (!eventFocus || !eventFocusTheme?.isPlaceEvent || !activeEventPlace) {
      return null;
    }
    return extractFocusCoords(eventFocus.resolvedLat, eventFocus.resolvedLng);
  }, [activeEventPlace, eventFocus, eventFocusTheme?.isPlaceEvent]);

  const eventLiveCoords = eventTargetMember
    ? extractFocusCoords(eventTargetMember.lat, eventTargetMember.lng)
    : null;
  const eventLiveLat = eventLiveCoords?.lat ?? null;
  const eventLiveLng = eventLiveCoords?.lng ?? null;
  const eventSpotLat = eventSpotCoords?.lat ?? null;
  const eventSpotLng = eventSpotCoords?.lng ?? null;
  const eventLiveBattery = eventTargetMember?.batteryLevel ?? null;
  const eventLiveCharging = eventTargetMember?.isCharging ?? null;

  let eventTrail: ReturnType<typeof buildEventTrailGeoJson> = null;
  if (
    eventFocus &&
    eventSpotLat != null &&
    eventSpotLng != null &&
    eventLiveLat != null &&
    eventLiveLng != null
  ) {
    const insideFocusedPlace =
      Boolean(eventFocusTheme?.isPlaceEvent && activeEventPlace) &&
      activeEventPlace != null &&
      haversineMeters(
        eventLiveLat,
        eventLiveLng,
        activeEventPlace.lat,
        activeEventPlace.lng
      ) <= activeEventPlace.radiusMeters;
    if (!insideFocusedPlace) {
      eventTrail = buildEventTrailGeoJson(
        eventSpotLat,
        eventSpotLng,
        eventLiveLat,
        eventLiveLng
      );
    }
  }

  const frameEventSpot = useCallback(
    (
      mode: "auto" | "event" | "live",
      spot: { lat: number; lng: number } | null,
      live: { lat: number; lng: number } | null,
      place: MapPlace | null,
      isPlaceEvent: boolean
    ) => {
      if (!cameraRef.current) return;
      const padding = { top: 130, bottom: 265, left: 52, right: 52 };

      if (mode === "live" && live) {
        cameraRef.current.flyTo({
          center: [live.lng, live.lat],
          zoom: Math.min(APP_CONFIG.maxMapZoom, 16),
          duration: CAMERA_FOCUS_DURATION_MS,
        });
        return;
      }

      if (isPlaceEvent && place) {
        cameraRef.current.fitBounds(
          computeCircleBounds(place.lat, place.lng, place.radiusMeters),
          { padding, duration: 750 }
        );
        return;
      }

      if (mode === "auto" && spot && live) {
        const dist = haversineMeters(spot.lat, spot.lng, live.lat, live.lng);
        if (dist >= 50 && dist <= EVENT_FIT_BOTH_MAX_METERS) {
          cameraRef.current.fitBounds(
            computePairBounds(spot.lat, spot.lng, live.lat, live.lng),
            { padding, duration: 750 }
          );
          return;
        }
      }

      if (spot) {
        cameraRef.current.flyTo({
          center: [spot.lng, spot.lat],
          zoom: Math.min(APP_CONFIG.maxMapZoom, 16),
          duration: CAMERA_FOCUS_DURATION_MS,
        });
      } else if (live) {
        cameraRef.current.flyTo({
          center: [live.lng, live.lat],
          zoom: Math.min(APP_CONFIG.maxMapZoom, 16),
          duration: CAMERA_FOCUS_DURATION_MS,
        });
      }
    },
    []
  );

  // Frame the camera once when a notification opens (and once again only if
  // delayed place/SOS coordinates resolve), never fighting user pans afterward.
  useEffect(() => {
    if (!eventFocus || !mapReady || !cameraRef.current) return;
    const isPlace = Boolean(eventFocusTheme?.isPlaceEvent);
    const coordKind = activeEventPlace
      ? "place"
      : eventSpotLat != null && eventSpotLng != null
        ? "spot"
        : eventLiveLat != null && eventLiveLng != null
          ? "live"
          : "none";
    if (coordKind === "none") return;
    const frameKey = `${eventFocus.id}:${coordKind}`;
    if (lastFramedEventKeyRef.current === frameKey) return;
    lastFramedEventKeyRef.current = frameKey;
    const spot =
      eventSpotLat != null && eventSpotLng != null
        ? { lat: eventSpotLat, lng: eventSpotLng }
        : null;
    const live =
      eventLiveLat != null && eventLiveLng != null
        ? { lat: eventLiveLat, lng: eventLiveLng }
        : null;
    frameEventSpot("auto", spot, live, activeEventPlace, isPlace);
  }, [
    activeEventPlace,
    eventFocus,
    eventFocusTheme?.isPlaceEvent,
    eventLiveLat,
    eventLiveLng,
    eventSpotLat,
    eventSpotLng,
    frameEventSpot,
    mapReady,
  ]);

  const handleSelectEventViewMode = (mode: "event" | "live") => {
    setEventFocus((current) =>
      current ? { ...current, viewMode: mode } : current
    );
    frameEventSpot(
      mode,
      eventSpotCoords,
      eventLiveCoords,
      activeEventPlace,
      Boolean(eventFocusTheme?.isPlaceEvent)
    );
  };

  const eventDeltaText = eventFocus
    ? buildEventFocusDeltaText({
        focus: eventFocus.focus,
        isSosActive: eventFocus.isSosActive,
        sosCancelledAt: eventFocus.sosCancelledAt,
        liveBatteryLevel: eventLiveBattery,
        liveIsCharging: eventLiveCharging,
        liveLat: eventLiveLat,
        liveLng: eventLiveLng,
        movedDistanceMeters: eventTrail?.distanceMeters ?? null,
        place: activeEventPlace,
      })
    : null;

  const eventTitle = eventFocus
    ? fallbackEventTitle(eventFocus.focus, eventFocus.isSosActive)
    : "";
  const eventBody = eventFocus
    ? resolveEventBody(eventFocus.focus, eventFocus.isSosActive)
    : null;
  const eventTimeLabel = eventFocus
    ? formatEventTimestamp(eventFocus.focus.createdAt)
    : "";
  const eventDirectionsTarget =
    eventFocus?.viewMode === "live"
      ? eventLiveCoords ?? eventSpotCoords
      : eventSpotCoords ?? eventLiveCoords;
  const eventSecondaryLabel = eventFocusTheme?.isPlaceEvent
    ? activeEventPlace
      ? "Place activity"
      : null
    : eventFocus?.focus.userId
      ? "History"
      : null;

  const handleEventSecondaryAction = useCallback(() => {
    if (!eventFocus) return;
    if (eventFocusTheme?.isPlaceEvent && activeEventPlace) {
      setMapFilter("both");
      setFilterMenuOpen(false);
      setSelectedPlaceId(activeEventPlace.id);
      setPlaceEventsReloadKey((k) => k + 1);
      clearEventFocus(false);
      setActivePanel("place-events");
      return;
    }
    const uid = eventFocus.focus.userId;
    if (uid) {
      router.push(`/member/${uid}`);
    }
  }, [activeEventPlace, clearEventFocus, eventFocus, eventFocusTheme?.isPlaceEvent, router]);

  // --- Refresh permissions, circle snapshot, notifications, and device status on focus ---
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const focusSeqAtStart = eventFocusSeqRef.current;
      (async () => {
        void refreshUnreadNotifications();
        void getNotificationPreferences()
          .then((prefs) => {
            if (!cancelled) setSosMutedUntil(prefs.sosMutedUntil);
          })
          .catch(() => undefined);
        await refreshPermissionState();
        if (cancelled || !mountedRef.current) return;
        const activeId = await getCircleId().catch(() => null);
        // Do not consume pendingMapFocus here: the dedicated effect below owns it
        // so navigation transitions and async permission checks can never race or
        // cancel an incoming notification focus. Also skip overwriting the circle
        // if a notification focus started while we awaited permissions.
        if (!cancelled && activeId && eventFocusSeqRef.current === focusSeqAtStart) {
          await focusCircleAndTarget(
            activeId,
            activeId,
            null,
            () => cancelled || !mountedRef.current
          );
        }
        if (!cancelled) {
          await verifyActiveDeviceSession({ notifyUser: true });
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [
      focusCircleAndTarget,
      refreshPermissionState,
      refreshUnreadNotifications,
      setSosMutedUntil,
    ])
  );

  // Focus the map when tapping an OS push notification, deep link, or inbox
  // "View on map" button. Intentionally do NOT tie cancellation to this
  // effect's cleanup because consuming pendingMapFocus sets it to null and
  // immediately re-runs cleanup before async fetches finish.
  useEffect(() => {
    if (
      !pendingMapFocus ||
      appState !== "active" ||
      authStatus !== "ready" ||
      !permissionSetupDone
    ) {
      return;
    }
    const focusTarget = consumePendingMapFocus();
    if (!focusTarget) return;
    void (async () => {
      const activeId = await getCircleId().catch(() => null);
      if (!mountedRef.current) return;
      const targetCircleId = focusTarget.circleId ?? activeId;
      if (targetCircleId) {
        await focusCircleAndTarget(
          targetCircleId,
          activeId,
          focusTarget,
          () => !mountedRef.current
        );
      } else if (isNotificationEventFocus(focusTarget)) {
        applyMapFocus(focusTarget, null, activeId);
      }
    })();
  }, [
    pendingMapFocus,
    appState,
    authStatus,
    permissionSetupDone,
    applyMapFocus,
    consumePendingMapFocus,
    focusCircleAndTarget,
  ]);

  // Restore the active SOS state after launch/foreground: the sender can cancel
  // their SOS, and receivers who missed the live broadcast can still stop or
  // cancel an active alert from an earlier notification.
  useEffect(() => {
    if (appState !== "active" || !circleId || !myUserId) return;
    let cancelled = false;
    void (async () => {
      const active = await getActiveSosForCircle(circleId).catch(
        () => [] as Awaited<ReturnType<typeof getActiveSosForCircle>>
      );
      if (cancelled) return;
      const own = active.find((event) => event.userId === myUserId);
      setMyActiveSos(
        own
          ? {
              id: own.id,
              createdAt: Date.parse(own.createdAt) || Date.now(),
            }
          : null
      );
      const other = active.find((event) => event.userId !== myUserId);
      if (other) {
        if (lastSosRef.current?.eventId !== other.id) {
          const receivedAt = Date.parse(other.createdAt) || Date.now();
          lastSosRef.current = {
            eventId: other.id,
            userId: other.userId,
            receivedAt,
          };
          const sosMuted = isSosAlarmMutedNow(
            useNotificationInboxStore.getState().sosMutedUntil
          );
          if (sosMuted) {
            setSosMutedBanner((current) =>
              current ?? {
                eventId: other.id,
                userId: other.userId,
                displayName: other.displayName,
                lat: other.lat,
                lng: other.lng,
              }
            );
          } else {
            setSosAlert((current) =>
              current ?? {
                eventId: other.id,
                userId: other.userId,
                displayName: other.displayName,
                lat: other.lat,
                lng: other.lng,
                receivedAt,
              }
            );
          }
        }
      } else {
        setSosAlert((current) => {
          if (!current) return current;
          return active.some((event) => event.id === current.eventId)
            ? current
            : null;
        });
        setSosMutedBanner((current) => {
          if (!current) return current;
          return active.some((event) => event.id === current.eventId)
            ? current
            : null;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appState, circleId, myUserId]);

  // Live unread notification badge updates while app is foregrounded.
  useEffect(() => {
    if (appState !== "active" || !myUserId) return;
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const subId = ++mapRealtimeSeq;

    void refreshUnreadNotifications();
    void (async () => {
      await syncRealtimeAuth().catch(() => undefined);
      if (cancelled) return;
      channel = supabase
        .channel(`map-notifications:${myUserId}:${subId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "user_notifications",
            filter: `user_id=eq.${myUserId}`,
          },
          () => {
            void refreshUnreadNotifications();
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [appState, myUserId, refreshUnreadNotifications]);

  // --- Supabase Realtime while foregrounded ---
  // Circle-scoped private broadcast channels (migration 0009). The client
  // authenticates the Realtime socket with its JWT and can only receive
  // topics for circles it belongs to; locations/SOS are broadcast server-side.
  useEffect(() => {
    if (appState !== "active" || !circleId || !myUserId) return;

    let cancelled = false;
    const channels: ReturnType<typeof supabase.channel>[] = [];
    const subId = ++mapRealtimeSeq;

    // Place arrival/left events (detected on the phone and stored by
    // report_place_event). Postgres Changes are RLS-protected by the
    // place_events select policy.
    const eventsChannel = supabase.channel(`place-events:${circleId}:${myUserId}:${subId}`);
    eventsChannel
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "place_events" },
        (payload: any) => {
          const row = payload?.new;
          if (!row?.id || row.circle_id !== circleId) return;
          setPlaceEventsReloadKey((k) => k + 1);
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
    channels.push(eventsChannel);

    // Place add/edit/delete by any circle member refreshes the circle snapshot.
    // Non-fatal if the places table is not in the Realtime publication: focus
    // and foreground resyncs still pick up changes.
    const placesChannel = supabase.channel(`places:${circleId}:${myUserId}:${subId}`);
    placesChannel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "places" },
        (payload: any) => {
          const row = payload?.new ?? payload?.old;
          if (!row || row.circle_id !== circleId) return;
          void reloadCircle();
        }
      )
      .subscribe();
    channels.push(placesChannel);

    void (async () => {
      await syncRealtimeAuth();
      if (cancelled) return;

      const locationsTopic = `circle:${circleId}:locations`;
      const sosTopic = `circle:${circleId}:sos`;
      const placesTopic = `circle:${circleId}:places`;
      const stalePrivate = supabase
        .getChannels()
        .filter(
          (ch) =>
            ch.topic === `realtime:${locationsTopic}` ||
            ch.topic === `realtime:${sosTopic}` ||
            ch.topic === `realtime:${placesTopic}`
        );
      if (stalePrivate.length > 0) {
        await Promise.all(
          stalePrivate.map((ch) => supabase.removeChannel(ch).catch(() => undefined))
        );
        if (cancelled) return;
      }

      // Assignment changes must reach members who just lost access (their
      // RLS-filtered places UPDATE/DELETE is not delivered). The server sends
      // a lightweight circle broadcast; everyone refetches through RLS.
      const placesBroadcastChannel = supabase.channel(placesTopic, {
        config: { private: true },
      });
      placesBroadcastChannel
        .on("broadcast", { event: "places_changed" }, ({ payload }: any) => {
          if (payload?.circle_id && payload.circle_id !== circleId) return;
          void reloadCircle();
        })
        .subscribe();
      channels.push(placesBroadcastChannel);

      const liveChannel = supabase.channel(locationsTopic, {
        config: { private: true },
      });
      liveChannel
        .on("broadcast", { event: "location" }, ({ payload }: any) => {
          const row = payload;
          if (!row?.user_id) return;
          if (!circleMemberIdsRef.current.has(row.user_id)) return;
          const existing = useLocationStore.getState().members[row.user_id];
          if (existing?.sharingPaused) return;
          setMember({
            userId: row.user_id,
            displayName: existing?.displayName ?? row.user_id,
            avatarUrl: existing?.avatarUrl ?? null,
            lat: Number(row.lat),
            lng: Number(row.lng),
            batteryLevel: row.battery_level ?? null,
            isCharging: row.is_charging ?? false,
            lastSeenAt: row.updated_at ?? row.recorded_at ?? new Date().toISOString(),
            placeId: existing?.placeId ?? null,
            placeName: existing?.placeName ?? null,
            distanceMeters: existing?.distanceMeters ?? null,
            status: existing?.status,
            sharingPaused: existing?.sharingPaused ?? false,
          });
        })
        .subscribe((status) => {
          if (cancelled) return;
          // Realtime channels rejoin on their own after transient errors; the
          // global offline banner is owned solely by the health monitor, so a
          // channel hiccup must not flip connection status here.
          if (status === "SUBSCRIBED") {
            void reloadCircle();
          }
        });
      channels.push(liveChannel);

      const sosChannel = supabase.channel(sosTopic, {
        config: { private: true },
      });
      sosChannel
      .on("broadcast", { event: "sharing_state" }, ({ payload }: any) => {
        const userId = typeof payload?.userId === "string" ? payload.userId : null;
        if (!userId || userId === myUserId) return;
        if (payload?.circleId && payload.circleId !== circleId) return;
        if (!circleMemberIdsRef.current.has(userId)) return;
        const paused = payload?.sharingPaused === true;
        setMemberSharingPaused(userId, paused);
        if (!paused) {
          void reloadCircle();
        }
      })
        .on("broadcast", { event: "sos" }, ({ payload }: any) => {
          if (!payload?.userId || payload.userId === myUserId) return;
          const now = Date.now();
          const eventId =
            typeof payload?.eventId === "string" ? payload.eventId : null;
          if (
            eventId &&
            lastSosRef.current?.eventId === eventId
          ) {
            return;
          }
          if (
            !eventId &&
            lastSosRef.current &&
            lastSosRef.current.userId === payload.userId &&
            now - lastSosRef.current.receivedAt < 60_000
          ) {
            return;
          }
          lastSosRef.current = {
            eventId,
            userId: payload.userId,
            receivedAt: now,
          };
          const sosMuted = isSosAlarmMutedNow(
            useNotificationInboxStore.getState().sosMutedUntil
          );
          if (sosMuted) {
            setSosMutedBanner({
              eventId,
              userId: payload.userId,
              displayName:
                payload.displayName ??
                useLocationStore.getState().members[payload.userId]?.displayName ??
                null,
              lat: typeof payload.lat === "number" ? payload.lat : 0,
              lng: typeof payload.lng === "number" ? payload.lng : 0,
            });
          } else {
            setSosAlert({
              eventId,
              userId: payload.userId,
              displayName: payload.displayName ?? null,
              circleName:
                (typeof payload?.circleName === "string" && payload.circleName.trim()) ||
                circleNameRef.current ||
                null,
              lat: typeof payload.lat === "number" ? payload.lat : 0,
              lng: typeof payload.lng === "number" ? payload.lng : 0,
              receivedAt: now,
            });
          }
          setPlaceEventsReloadKey((k) => k + 1);
        })
        .on("broadcast", { event: "sos_cancelled" }, ({ payload }: any) => {
          const eventId =
            typeof payload?.eventId === "string" ? payload.eventId : null;
          const senderId =
            typeof payload?.userId === "string" ? payload.userId : null;
          if (senderId && senderId === myUserId) {
            setMyActiveSos((current) => {
              if (!current) return null;
              if (eventId && current.id !== eventId) return current;
              return null;
            });
            return;
          }
          stopSosAlarm();
          setSosAlert((current) => {
            if (!current) return null;
            if (eventId && current.eventId && current.eventId !== eventId) {
              return current;
            }
            return null;
          });
          setSosMutedBanner((current) => {
            if (!current) return null;
            if (eventId && current.eventId && current.eventId !== eventId) {
              return current;
            }
            return null;
          });
          setPlaceEventsReloadKey((k) => k + 1);
        })
        .subscribe();
      channels.push(sosChannel);
    })();

    return () => {
      cancelled = true;
      for (const channel of channels) {
        void supabase.removeChannel(channel);
      }
      if (placeEventTimerRef.current) clearTimeout(placeEventTimerRef.current);
    };
  }, [
    appState,
    circleId,
    myUserId,
    setMember,
    setMemberSharingPaused,
    reloadCircle,
  ]);

  // --- Circle switcher: save, reseed members, resubscribe Realtime ---
  const handleCircleChange = useCallback(
    async (id: string, name: string) => {
      clearEventFocus();
      stopSosAlarm();
      setSosAlert(null);
      setMyActiveSos(null);
      setSosMutedBanner(null);
      setPlaceEventBanner(null);
      setSelectedMember(null);
      setActivePanel(null);
      setSelectedPlaceId(null);
      setCircleIdState(id);
      setCircleNameState(name);
      // Old-circle places/state/queued events must not leak into the new one.
      await clearLocalGeofenceForCircleSwitch().catch(() => undefined);
      await setCircleId(id);
      try {
        setCircleError(null);
        const circle = await apiGetCircle(id);
        if (circle) {
          applyCircle(circle);
        }
      } catch (err) {
        if (isCircleAccessLostError(err)) {
          const recovered = await recoverFromLostCircleAccess(id);
          if (recovered) return;
        }
        // Keep the previous members visible on transient failure, never blank the map.
        setCircleError(
          formatUserFacingError(err, "Couldn't switch circles. Please try again.")
        );
      }
    },
    [applyCircle, clearEventFocus, recoverFromLostCircleAccess]
  );

  const uploadForegroundPoint = useCallback(
    async (userId: string, basePoint: LocationPoint) => {
      try {
        let batteryLevel: number | null = null;
        let isCharging = false;
        try {
          const level = await Battery.getBatteryLevelAsync();
          const state = await Battery.getBatteryStateAsync();
          batteryLevel = level >= 0 ? Math.round(level * 100) : null;
          isCharging =
            state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
        } catch {
          // Battery is optional; still send the location point.
        }

        const point: LocationPoint = {
          ...basePoint,
          batteryLevel,
          isCharging,
        };

        // Durable-first: enqueue, then flush all due points. Failed sends stay
        // queued with their backoff timestamp and are retried later.
        const result = await queueAndUploadLocations(userId, [point]);
        if (result.lastError) {
          console.warn("Foreground upload queued for retry:", result.lastError);
        }
        // Also retry any queued arrival/left events on the upload cadence.
        await flushPlaceEvents(userId).catch(() => undefined);
      } catch (e) {
        console.warn("Offline queue unavailable:", e instanceof Error ? e.message : e);
      } finally {
        foregroundUploadInFlightRef.current = false;
      }
    },
    []
  );

  const sendCurrentLocation = useCallback(async () => {
    // The OS background task owns writes while the app is not active.
    if (AppState.currentState !== "active" || !location) return;
    const locationSnapshot = location;

    // Local buffering, geofence detection, sampling, and the upload decision
    // are serialized so a 3s fix is never dropped while another is processing.
    const task = foregroundLocalChainRef.current.then(async () => {
      if (AppState.currentState !== "active") return;

      const userId = myUserId ?? (await getCurrentUserId());
      if (!userId) return;

      // Paused sharing: keep showing my own dot, but send nothing.
      if (await getSharingPaused().catch(() => false)) return;

      const rawTimestamp = locationSnapshot.timestamp ?? Date.now();
      const recordedAtMs = Number.isFinite(rawTimestamp) ? rawTimestamp : Date.now();
      const basePoint: LocationPoint = {
        lat: locationSnapshot.coords.latitude,
        lng: locationSnapshot.coords.longitude,
        accuracy: locationSnapshot.coords.accuracy ?? null,
        speed: locationSnapshot.coords.speed ?? null,
        recordedAt: new Date(recordedAtMs).toISOString(),
      };

      // Every 3s fix goes to the local 48h buffer and phone-side arrival/left
      // detection. Confirmed events are queued with a stable client event id
      // and sent immediately, before the 30s/60s location upload.
      try {
        const newEvents = await processLocationFixForGeofence(
          userId,
          circleId,
          basePoint
        );
        if (newEvents.length > 0) {
          void flushPlaceEvents(userId).catch(() => undefined);
        }
      } catch (e) {
        console.warn(
          "Local geofence unavailable:",
          e instanceof Error ? e.message : e
        );
      }

      // Use the same hysteresis-based movement state as background tracking,
      // then apply the foreground upload cadence: 30s moving, 60s stationary.
      let mode: "moving" | "stationary" = "moving";
      try {
        const sampling = await evaluateSampling([basePoint]);
        mode = sampling.mode;
      } catch (e) {
        console.warn(
          "Sampling evaluation unavailable:",
          e instanceof Error ? e.message : e
        );
      }

      // Uploads run outside this local-processing chain so a slow network
      // never delays local arrival/left detection for newer fixes.
      if (foregroundUploadInFlightRef.current) return;
      const nowMs = Date.now();
      const lastCaptured = await getLastCapturedLocation().catch(() => null);
      if (
        !shouldWriteForegroundPoint({
          mode,
          nowMs,
          lastCapturedAtMs: lastCaptured?.capturedAt ?? null,
        })
      ) {
        return;
      }

      // Mark in-flight/captured before any network work so the next watcher
      // tick cannot schedule a duplicate upload while this one is pending.
      foregroundUploadInFlightRef.current = true;
      await setLastCapturedLocation(basePoint.lat, basePoint.lng, nowMs).catch(
        () => undefined
      );
      void uploadForegroundPoint(userId, basePoint);
    }).catch((e) => {
      console.warn(
        "Foreground location processing failed:",
        e instanceof Error ? e.message : e
      );
    });

    foregroundLocalChainRef.current = task;
    await task;
  }, [circleId, location, myUserId, uploadForegroundPoint]);

  useEffect(() => {
    if (!location) return;
    void sendCurrentLocation();
  }, [location, sendCurrentLocation]);

  const handleSOS = useCallback(async () => {
    if (!circleId || (!location && !myActiveSos)) return;
    clearEventFocus();
    setFilterMenuOpen(false);
    setStylePickerOpen(false);
    setActivePanel("sos");
  }, [circleId, clearEventFocus, location, myActiveSos]);

  const handleSosSent = useCallback(
    (eventId: string, allEventIds?: string[]) => {
      setMyActiveSos({
        id: eventId,
        createdAt: Date.now(),
        relatedIds:
          allEventIds && allEventIds.length > 0 ? allEventIds : [eventId],
      });
    },
    []
  );

  const handleCancelMySos = useCallback(async (eventId: string) => {
    await cancelSOS(eventId);
    stopSosAlarm();
    setMyActiveSos((current) => {
      if (!current) return null;
      const remaining = (current.relatedIds ?? [current.id]).filter(
        (id) => id !== eventId
      );
      if (remaining.length === 0) return null;
      return {
        ...current,
        id: remaining[0],
        relatedIds: remaining,
      };
    });
    setSosAlert((current) =>
      current && current.eventId === eventId ? null : current
    );
  }, []);

  const handleCancelReceivedSos = useCallback(
    async (alert: { eventId?: string | null; userId: string }) => {
      if (!alert.eventId) {
        stopSosAlarm();
        setSosAlert(null);
        return;
      }
      await cancelSOS(alert.eventId);
      stopSosAlarm();
      setSosAlert((current) =>
        current && current.eventId === alert.eventId ? null : current
      );
    },
    []
  );

  const handleViewSosOnMap = useCallback(
    (alert: { eventId?: string | null; userId: string; lat: number; lng: number }) => {
      stopSosAlarm();
      // Tapping "View on map" acknowledges the alert so the dialog dismisses
      // and the map/location is actually visible.
      lastSosRef.current = {
        eventId: alert.eventId ?? null,
        userId: alert.userId,
        receivedAt: Date.now(),
      };
      setSosAlert((current) =>
        current && current.userId === alert.userId ? null : current
      );
      if (alert.lat != null && alert.lng != null) {
        setMapFilter("both");
        setFilterMenuOpen(false);
        dismissFan();
        focusCamera(alert.lat, alert.lng, 16);
        // Only open the member sheet if we already know this member; the
        // matching Realtime update will populate the pin shortly.
        const m = Object.values(members)
          .filter(Boolean)
          .find((x) => x.userId === alert.userId);
        if (m) {
          setSelectedPlaceId(null);
          setSelectedMember(alert.userId);
          setActivePanel("member");
        }
      }
    },
    [dismissFan, focusCamera, members],
  );

  const handleActivitySosFocus = useCallback(
    (item: CircleActivityItem) => {
      setActivePanel(null);
      setSelectedPlaceId(null);
      if (item.lat == null || item.lng == null) return;
      setMapFilter("both");
      setFilterMenuOpen(false);
      dismissFan();
      focusCamera(item.lat, item.lng, 16);
      const member = Object.values(members)
        .filter(Boolean)
        .find((m) => m.userId === item.userId);
      if (member) {
        setSelectedMember(item.userId);
        setActivePanel("member");
      }
    },
    [dismissFan, focusCamera, members],
  );

  // Permission setup overlay: shown on first launch before the map is usable.
  // Wait for persisted flags first so returning users never see the setup
  // screen flash for a frame while hydration resolves.
  if (!permissionSetupHydrated) {
    return <View style={{ flex: 1, backgroundColor: "#240047" }} />;
  }

  if (!permissionSetupDone) {
    return (
      <View style={{ flex: 1, backgroundColor: "#240047" }}>
        <StatusBar style={connStatus !== "online" ? "light" : "dark"} />
        <PermissionSetup
          visible={bootComplete}
          onFinish={() => {
            // Refresh through the same path used by the map so permission
            // state, the reminder banner, and foreground tracking stay in sync.
            void refreshPermissionState();
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar style={connStatus !== "online" ? "light" : "dark"} />

      {/* Map host wrapping the map and floating solid controls (no native blur). */}
      <GlassBlurTarget style={styles.mapFill} background={
        <Map
          ref={mapRef}
          style={styles.map}
          mapStyle={activeMapStyle.style as unknown as StyleSpecification}
          logo={false}
          compass={false}
          touchRotate={!orientationLocked}
          touchPitch={!orientationLocked}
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
          onRegionWillChange={(e) => {
            markMapMoving(true);
            onFanRegionWillChange(e.nativeEvent.userInteraction);
          }}
          onRegionIsChanging={(e) => {
            markMapMoving(true);
            syncMapOrientation(e.nativeEvent);
            onFanRegionIsChanging(e.nativeEvent.userInteraction);
          }}
          onRegionDidChange={(e) => {
            // Only settle-time updates: bump the callout projection key once
            // per gesture/animation, never on every region frame.
            if (selectedMember) {
              setCameraKey((k) => k + 1);
            }
            syncMapOrientation(e.nativeEvent);
            onFanRegionDidChange();
            markMapMoving(false);
          }}
          onPress={() => {
            const hadFan = dismissFan();
            setSelectedPlaceId(null);
            setStylePickerOpen(false);
            setFilterMenuOpen(false);
            setActivePanel((prev) =>
              prev === "circle-menu" ? null : prev
            );
            if (!hadFan) {
              clearSelectedMember();
            }
          }}
        >
          <Camera
            ref={cameraRef}
            minZoom={APP_CONFIG.minMapZoom}
            maxZoom={APP_CONFIG.maxMapZoom}
            initialViewState={{ center: [0, 0], zoom: 2, pitch: mapPitch }}
          />
          {placeCircles}
          {placeMarkers}
          {eventFocus && eventFocusTheme && (
            <NotificationEventMapOverlay
              focusKey={eventFocus.id}
              theme={eventFocusTheme}
              eventLat={eventSpotCoords?.lat ?? null}
              eventLng={eventSpotCoords?.lng ?? null}
              crossingPoint={eventCrossingCoords}
              trail={eventTrail}
              hidePointPin={Boolean(eventFocusTheme.isPlaceEvent && activeEventPlace)}
              onPinPress={() =>
                frameEventSpot(
                  "event",
                  eventSpotCoords,
                  eventLiveCoords,
                  activeEventPlace,
                  Boolean(eventFocusTheme?.isPlaceEvent)
                )
              }
            />
          )}
          {myMarker}
          {clusterMarkers}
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

        {activeFan && (
          <PinFanOverlay
            key={activeFan.openId}
            spotPoint={activeFan.spotPoint}
            ringRadius={activeFan.ringRadius}
            items={activeFan.items.map((item) => {
              const resolved = resolveMemberProfile(item.member);
              return {
                userId: item.userId,
                displayName: resolved.displayName,
                avatarUrl: resolved.avatarUrl,
                dx: item.dx,
                dy: item.dy,
              };
            })}
            closing={activeFan.closing}
            reduceMotion={fanReduceMotion}
            selectedUserId={selectedMember}
            onSelectMember={handleSelectFromFan}
            onDismiss={dismissFan}
            onCloseAnimationEnd={handleCloseAnimationEnd}
          />
        )}

        <TopScrim />

        {/* Header: circle menu (left) + notification bell & profile avatar (right) */}
        <View
          pointerEvents="box-none"
          style={[
            styles.header,
            circleMenuOpen && styles.headerRaised,
            { top: insets.top + 8 },
          ]}
        >
          <CircleMenu
            open={circleMenuOpen}
            onOpenChange={(open) => {
              setFilterMenuOpen(false);
              setStylePickerOpen(false);
              setActivePanel(open ? "circle-menu" : null);
            }}
            circleId={circleId}
            circleName={circleName}
            circleIcon={circleIcon}
            memberCount={membersArray.length}
            onCircleChange={handleCircleChange}
            onSettings={() => router.push("/circle-settings")}
            onJoinCircle={() => router.push("/join-circle")}
            onCreateCircle={() => router.push("/create-circle")}
          />
          <View pointerEvents="box-none" style={styles.headerRightActions}>
            <View style={styles.bellWrap}>
              <GlassIconButton
                icon="notifications-outline"
                accessibilityLabel={
                  unreadNotificationCount > 0
                    ? `Notifications, ${unreadNotificationCount} unread`
                    : "Notifications"
                }
                onPress={() => {
                  dismissPopovers();
                  router.push("/notifications");
                }}
                tint={GLASS_INK}
              />
              {unreadNotificationCount > 0 && (
                <View style={styles.bellBadge} pointerEvents="none">
                  <Text style={styles.bellBadgeText} allowFontScaling={false}>
                    {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
                  </Text>
                </View>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Account settings"
              hitSlop={8}
              style={styles.profilePressable}
              onPressIn={handleProfilePressIn}
              onPressOut={handleProfilePressOut}
              onPress={() => {
                dismissPopovers();
                router.push("/settings");
              }}
            >
              <Animated.View
                style={[
                  styles.profileButtonHalo,
                  buttonHalo("secondary"),
                  { transform: [{ scale: profileScale }] },
                ]}
              >
                <GlassSurface
                  style={[glassButton(22), styles.profileButtonSurface]}
                  tint="default"
                  washStyle={buttonGlassOverlay("light")}
                >
                  <ProfileAvatar uri={myAvatarUrl} name={myDisplayName} size={36} />
                </GlassSurface>
              </Animated.View>
            </Pressable>
          </View>
        </View>

        {/* Top floating Event Mode indicator when inspecting a notification */}
        <Presence
          visible={!!(eventFocus && eventFocusTheme)}
          from="top"
          distance={10}
          style={[styles.eventBannerWrap, { top: insets.top + 64 }]}
        >
          {eventFocus && eventFocusTheme ? (
            <NotificationEventBanner
              theme={eventFocusTheme}
              timeLabel={eventTimeLabel}
              onClose={() => clearEventFocus()}
            />
          ) : null}
        </Presence>

        {/* Places-only empty hint */}
        {!eventFocus &&
          !sosMutedBanner &&
          mapFilter === "places" &&
          places.length === 0 &&
          !placeEventBanner && (
            <View style={[styles.noPlacesWrap, { top: insets.top + 64 }]}>
              <GlassPill
                compact
                onPress={() => router.push("/places")}
                accessibilityLabel="No places yet. Add a place"
              >
                <Ionicons
                  name="add-circle-outline"
                  size={16}
                  color={GLASS_PURPLE}
                />
                <Text style={styles.noPlacesText}>
                  No places yet · Add a place
                </Text>
              </GlassPill>
            </View>
          )}

        {/* Quiet tappable SOS banner when this device's SOS alarm is muted */}
        <Presence
          visible={!eventFocus && !!sosMutedBanner}
          from="top"
          distance={8}
          duration={200}
          exitDuration={140}
          style={[styles.sosMutedBannerWrap, { top: insets.top + 64 }]}
        >
          {sosMutedBanner && (
            <View style={styles.sosMutedBanner}>
              <Pressable
                style={styles.sosMutedBannerMain}
                accessibilityRole="button"
                accessibilityLabel={`SOS from ${sosMutedBanner.displayName || "Someone"}, alarm muted. View on map`}
                onPress={handleViewMutedSos}
              >
                <Ionicons name="volume-mute" size={16} color="#B45309" />
                <Text style={styles.sosMutedBannerText} numberOfLines={1}>
                  SOS from {sosMutedBanner.displayName || "Someone"} (alarm muted)
                </Text>
                <Text style={styles.sosMutedBannerAction}>View</Text>
              </Pressable>
              <Pressable
                style={styles.sosMutedBannerClose}
                accessibilityRole="button"
                accessibilityLabel="Dismiss muted SOS banner"
                hitSlop={8}
                onPress={() => setSosMutedBanner(null)}
              >
                <Ionicons name="close" size={16} color="#92400E" />
              </Pressable>
            </View>
          )}
        </Presence>

        {/* Place arrival/left banner (foreground only; hidden while inspecting an alert) */}
        <Presence
          visible={!eventFocus && !sosMutedBanner && !!placeEventBanner}
          from="top"
          distance={10}
          style={[styles.placeEventWrap, { top: insets.top + 64 }]}
        >
          <GlassPill>
            <Text style={styles.placeEventText}>{placeEventBanner ?? ""}</Text>
          </GlassPill>
        </Presence>

        {/* Right stack: locate / layers / plus */}
        <View
          style={[
            styles.rightStack,
            styleMenuVisible && styles.rightStackRaised,
            { top: insets.top + 64 },
          ]}
        >
          <GlassIconButton
            icon="locate-outline"
            accessibilityLabel={
              permissionDenied
                ? "Location permission required. Open permission settings"
                : "Recenter map"
            }
            onPress={handleRecenterPress}
            tint={GLASS_INK_ON_PURPLE}
            wash="purple"
          />
          <GlassIconButton
            icon="layers-outline"
            accessibilityLabel="Map style"
            accessibilityState={{ expanded: styleMenuVisible }}
            onPress={() => {
              setFilterMenuOpen(false);
              setStylePickerOpen((open) => !open);
            }}
            tint={GLASS_INK}
          />
          <Presence
            visible={styleMenuVisible}
            from="scaleTop"
            distance={6}
            duration={180}
            exitDuration={130}
            style={styles.styleMenu}
          >
            <View style={styles.styleMenuCard}>
              <ScrollView
                style={{ maxHeight: Math.min(460, windowHeight * 0.6) }}
                showsVerticalScrollIndicator={false}
              >
                {MAP_STYLE_GROUPS.map((group) => (
                  <View key={group.id}>
                    <Text style={styles.styleGroupTitle}>{group.title}</Text>
                    {MAP_STYLES.filter((option) => option.group === group.id).map(
                      (option) => {
                        const active = option.id === mapStyleId;
                        return (
                          <Pressable
                            key={option.id}
                            accessibilityRole="button"
                            accessibilityLabel={option.label}
                            accessibilityState={{ selected: active }}
                            style={[
                              styles.styleMenuItem,
                              active && styles.styleMenuItemActive,
                            ]}
                            onPress={() => {
                              setMapStyleId(option.id);
                              setStylePickerOpen(false);
                              cameraRef.current?.setStop({
                                pitch: option.pitch ?? 0,
                                duration: 500,
                              });
                            }}
                          >
                            <Ionicons
                              name={option.icon}
                              size={16}
                              color={active ? GLASS_PURPLE : GLASS_INK_MUTED}
                              style={styles.styleMenuIcon}
                            />
                            <Text
                              style={[
                                styles.styleMenuText,
                                active && styles.styleMenuTextActive,
                              ]}
                            >
                              {option.label}
                            </Text>
                            {active && (
                              <Ionicons
                                name="checkmark"
                                size={16}
                                color={GLASS_PURPLE}
                              />
                            )}
                          </Pressable>
                        );
                      }
                    )}
                  </View>
                ))}
                <View style={styles.styleMenuDivider} />
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Lock map rotation and tilt"
                  accessibilityState={{ checked: orientationLocked }}
                  style={styles.styleMenuItem}
                  onPress={handleToggleOrientationLock}
                >
                  <Ionicons
                    name={
                      orientationLocked
                        ? "lock-closed-outline"
                        : "lock-open-outline"
                    }
                    size={16}
                    color={orientationLocked ? GLASS_PURPLE : GLASS_INK_MUTED}
                    style={styles.styleMenuIcon}
                  />
                  <Text style={styles.styleMenuText}>
                    Lock rotation & tilt
                  </Text>
                  {orientationLocked && (
                    <Ionicons
                      name="checkmark"
                      size={16}
                      color={GLASS_PURPLE}
                    />
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </Presence>
          <GlassIconButton
            icon="add-outline"
            accessibilityLabel="Add place"
            onPress={() => {
              setFilterMenuOpen(false);
              router.push("/places");
            }}
            tint={GLASS_INK_ON_PURPLE}
            wash="purple"
          />
          <Presence
            visible={orientationMisaligned}
            from="scale"
            distance={6}
            duration={180}
            exitDuration={130}
          >
            {orientationMisaligned ? (
              <GlassIconButton
                icon="compass-outline"
                accessibilityLabel="Reset map orientation to north"
                onPress={resetMapAlignment}
                tint={GLASS_INK}
              />
            ) : null}
          </Presence>
        </View>

        {__DEV__ && !eventFocus && activePanel !== "circle-menu" && (
          <DevPinSimulator
            topOffset={insets.top + 64}
            resolveAnchor={async () => {
              const center = await mapRef.current?.getCenter().catch(() => null);
              if (center && (center[0] !== 0 || center[1] !== 0)) {
                return { lat: center[1], lng: center[0] };
              }
              if (location) {
                return {
                  lat: location.coords.latitude,
                  lng: location.coords.longitude,
                };
              }
              const firstMember = renderableMembers.find(
                (m: any) => !isDevDummyUserId(m.userId),
              );
              if (firstMember) {
                return { lat: firstMember.lat, lng: firstMember.lng };
              }
              return null;
            }}
            onClearSelectedDummy={() => {
              if (isDevDummyUserId(selectedMember)) {
                setSelectedMember(null);
                setActivePanel(null);
              }
            }}
          />
        )}

        {/* Bottom-left: locating feedback */}
        {!eventFocus && permissionChecked && !location && !permissionDenied && (
          <GlassPill
            onPress={handleLocatingPress}
            style={[styles.locatingPill, { bottom: insets.bottom + 85 }]}
          >
            {locatingStage !== "gpsOff" && (
              <ActivityIndicator size="small" color={GLASS_INK} style={{ marginRight: 2 }} />
            )}
            <Text style={styles.locatingText}>
              {locatingStage === "gpsOff"
                ? "Location is off , tap to turn it on."
                : locatingStage === "stalled"
                  ? "Still locating… check that location is on. Tap to retry."
                  : "Getting your location…"}
            </Text>
          </GlassPill>
        )}
        {/* Single permission entry point: opens the full permissions modal. */}
        {!eventFocus && missingKeys.length > 0 && (
          <GlassPill
            wash="purple"
            onPress={openPermissionChecklist}
            style={[styles.permissionPill, { bottom: insets.bottom + 95 }]}
            accessibilityLabel="Permissions off. Open permissions"
          >
            <Ionicons
              name="shield-checkmark-outline"
              size={16}
              color={GLASS_INK_ON_PURPLE}
            />
            <Text style={styles.permissionPillText}>
              {missingKeys.length === 1
                ? "1 permission off"
                : `${missingKeys.length} permissions off`}
            </Text>
          </GlassPill>
        )}

        {/* Paused sharing chip , tap to resume */}
        {!eventFocus && sharingPaused && (
          <GlassPill
            onPress={() => void handleResumeSharing()}
            style={[
              styles.sharingChip,
              { bottom: insets.bottom + (missingKeys.length > 0 ? 150 : 88) },
            ]}
          >
            <Text style={styles.locatingText}>Sharing paused · Resume</Text>
          </GlassPill>
        )}

        {eventFocus && eventFocusTheme ? (
          <View style={[styles.eventCardWrap, { bottom: insets.bottom + 16 }]}>
            <NotificationEventCard
              theme={eventFocusTheme}
              title={eventTitle}
              body={eventBody}
              deltaText={eventDeltaText}
              viewMode={eventFocus.viewMode}
              hasLiveTarget={Boolean(eventLiveCoords)}
              hasEventTarget={Boolean(eventSpotCoords)}
              canDirections={Boolean(eventDirectionsTarget)}
              secondaryLabel={eventSecondaryLabel}
              onSelectViewMode={handleSelectEventViewMode}
              onSecondaryAction={handleEventSecondaryAction}
              onDirections={
                eventDirectionsTarget
                  ? () =>
                      handleMemberDirections(
                        eventDirectionsTarget.lat,
                        eventDirectionsTarget.lng
                      )
                  : undefined
              }
              onClose={() => clearEventFocus()}
            />
          </View>
        ) : activePanel && activePanel !== "circle-menu" ? null : (
          <View style={[styles.bottomBar, { bottom: insets.bottom + 20 }]}>
            <GlassPill
              compact
              onPress={handleSOS}
              wash="rose"
              disabled={!circleId || (!location && !myActiveSos)}
            >
              <Text style={styles.sosText}>
                {myActiveSos
                  ? "Cancel SOS"
                  : !location
                    ? "Locating…"
                    : !circleId
                      ? "Set Up SOS"
                      : "SOS"}
              </Text>
            </GlassPill>
            <GlassPill
              compact
              onPress={() => {
                setFilterMenuOpen(false);
                setStylePickerOpen(false);
                setActivePanel("members");
              }}
              accessibilityLabel="Circle members"
            >
              <Ionicons name="people-outline" size={16} color={GLASS_PURPLE} />
              <Text style={styles.bottomPillText}>Members</Text>
            </GlassPill>
            <GlassPill
              compact
              onPress={() => {
                setFilterMenuOpen(false);
                setStylePickerOpen(false);
                setSelectedPlaceId(null);
                setPlaceEventsReloadKey((k) => k + 1);
                setActivePanel("place-events");
              }}
              accessibilityLabel="Circle activity"
            >
              <Ionicons name="pulse-outline" size={16} color={GLASS_INK} />
              <Text style={styles.bottomPillText}>Activity</Text>
            </GlassPill>
            <View style={styles.bottomFilterWrap}>
              <MapVisibilityToggle
                value={mapFilter}
                open={filterMenuVisible}
                onOpenChange={handleFilterMenuOpenChange}
              />
            </View>
          </View>
        )}

        {/* Light-dismiss layer: one outside tap closes whichever popover is open. */}
        {hasOpenPopover && (
          <Pressable
            style={styles.popoverDismissLayer}
            onPress={dismissPopovers}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        )}

        {!eventFocus && !activePanel && (
          <MapVisibilityMenu
            value={mapFilter}
            onChange={handleMapFilterChange}
            open={filterMenuVisible}
          />
        )}

        {/* Member callout overlay: absolute positioned by pixel projection */}
        {!eventFocus &&
          selectedMemberData &&
          selectedMember &&
          mapReady &&
          calloutLngLat && (
          <MemberCallout
            mapRef={mapRef}
            lng={calloutLngLat[0]}
            lat={calloutLngLat[1]}
            cameraKey={cameraKey}
            presence={presence}
            member={selectedMemberData}
            pinOffsetDp={calloutPinOffset}
            hidden={mapMoving}
            onPress={clearSelectedMember}
          />
        )}

        {/* Member bottom sheet: name, place status, dwell/since, actions */}
        <GlassSheet
          visible={activePanel === "member"}
          onClose={closeMemberSheet}
          onClosed={handleMemberSheetClosed}
          surface="solid"
        >
          <MemberSheet
            member={selectedMemberData ?? null}
            presence={presence ?? null}
            address={address}
            onClose={closeMemberSheet}
            onDirections={handleMemberDirections}
            onHistory={() => {
              if (selectedMember) router.push(`/member/${selectedMember}`);
            }}
          />
        </GlassSheet>

        {/* Sheets: only one panel visible at a time; opening a panel closes CircleMenu */}
        <GlassSheet
          visible={activePanel === "members"}
          surface="solid"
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
          visible={activePanel === "place-events"}
          surface="solid"
          onClose={() => {
            setActivePanel(null);
            setSelectedPlaceId(null);
          }}
        >
          <PlaceActivitySheet
            circleId={circleId}
            placeId={activeSelectedPlaceId}
            placeName={activeSelectedPlace?.name ?? null}
            hasPlaces={places.length > 0}
            reloadKey={placeEventsReloadKey}
            onClose={() => {
              setActivePanel(null);
              setSelectedPlaceId(null);
            }}
            onFocusSos={handleActivitySosFocus}
            placesList={places.map((place) => ({ id: place.id, name: place.name }))}
            memberCount={membersArray.length}
            membersHereNow={membersArray
              .filter((member: any) => Boolean(member?.placeName))
              .map((member: any) => {
                const resolved = resolveMemberProfile(member);
                return {
                  userId: member.userId,
                  displayName: resolved.displayName ?? "Member",
                  avatarUrl: resolved.avatarUrl ?? null,
                  placeId: member.placeId ?? null,
                  placeName: member.placeName as string,
                };
              })}
          />
        </GlassSheet>
        <GlassSheet
          visible={activePanel === "sos"}
          surface="solid"
          dismissDisabled={sosLockDismiss}
          onClose={() => {
            if (!sosLockDismiss) setActivePanel(null);
          }}
        >
          <SosSheet
            onClose={() => {
              setSosLockDismiss(false);
              setActivePanel(null);
            }}
            lat={location?.coords.latitude ?? 0}
            lng={location?.coords.longitude ?? 0}
            circleId={circleId}
            circleName={circleName}
            availableCircles={myCircles.map((c) => ({
              id: c.id,
              name: c.name,
              memberCount: c.memberCount,
            }))}
            recipients={membersArray
              .filter((m) => m.userId !== myUserId)
              .map((m) => {
                const resolved = resolveMemberProfile(m);
                return {
                  userId: m.userId,
                  displayName: resolved.displayName,
                  avatarUrl: resolved.avatarUrl,
                };
              })}
            memberCount={membersArray.filter((m) => m.userId !== myUserId).length}
            activeSosId={myActiveSos?.id ?? null}
            activeSosEventIds={myActiveSos?.relatedIds ?? []}
            onSent={handleSosSent}
            onCancelSos={handleCancelMySos}
            onDismissLockChange={setSosLockDismiss}
          />
        </GlassSheet>

        {/* Incoming SOS alert , full attention, above every sheet. */}
        <SosAlertDialog
          visible={!!sosAlert}
          alert={sosAlert}
          myUserId={myUserId}
          myLat={location?.coords.latitude ?? null}
          myLng={location?.coords.longitude ?? null}
          onDismiss={() => {
            stopSosAlarm();
            setSosAlert(null);
          }}
          onViewOnMap={handleViewSosOnMap}
          onCancelSos={handleCancelReceivedSos}
        />

        {/* Circle load failure: solid card overlay only when no cached members exist. */}
        {circleError && membersArray.length === 0 && (
          <ErrorNotice
            variant="overlay"
            title="Couldn't load your circle"
            message={circleError}
            onRetry={reloadCircle}
          />
        )}

        {/* Permissions modal: all permissions with on/off status and actions. */}
        <PermissionChecklistSheet
          visible={showChecklistSheet}
          onClose={closePermissionChecklist}
          state={permissionState}
          onPermissionsChanged={handlePermissionsChanged}
          onAllGranted={handleAllPermissionsGranted}
        />

        {/* Blocking location modal: services off, app permission revoked, or
            background location revoked. Blocks the map until fixed. */}
        <LocationSettingsModal
          visible={bootComplete && locationBlockReason !== null}
          reason={locationBlockReason ?? "services"}
          onTurnOn={handleTurnOnLocationSettings}
          onOpenSettings={handleOpenLocationSettings}
        />
      </GlassBlurTarget>

      {/* Status bar stays on top of everything */}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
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
    zIndex: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  headerRaised: {
    // Keep the header's circle trigger and dropdown above the dismiss layer.
    zIndex: 50,
  },
  popoverDismissLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 40,
  },
  noPlacesWrap: {
    position: "absolute",
    left: 16,
    zIndex: 4,
  },
  noPlacesText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  headerRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  bellWrap: {
    width: 44,
    height: 44,
    position: "relative",
  },
  bellBadge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: "#DC2626",
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  bellBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
    includeFontPadding: false,
  },
  profilePressable: {
    width: 44,
    height: 44,
    borderRadius: 22,
    flexShrink: 0,
  },
  profileButtonHalo: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  profileButtonSurface: {
    width: 44,
    height: 44,
  },
  rightStack: {
    position: "absolute",
    right: 16,
    gap: 10,
  },
  rightStackRaised: {
    // Keep the style picker above the popover dismiss layer (zIndex 40) only
    // while it is actively shown over the map.
    zIndex: 50,
  },
  styleMenu: {
    position: "absolute",
    right: 54,
    top: 54,
    width: 190,
    borderRadius: GLASS_RADIUS_LG,
    zIndex: 15,
    // Use boxShadow instead of Android `elevation`: elevation casts a dark
    // rectangular shadow through translucent/fading Views during open/close.
    boxShadow: "0 8px 24px rgba(36, 0, 71, 0.14)",
  },
  styleMenuCard: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: GLASS_RADIUS_LG,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.08)",
    paddingVertical: 4,
    overflow: "hidden",
  },
  styleGroupTitle: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: GLASS_INK_MUTED,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 2,
  },
  styleMenuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(0, 0, 0, 0.12)",
    marginVertical: 4,
  },
  styleMenuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  styleMenuItemActive: {
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  styleMenuIcon: {
    width: 18,
  },
  styleMenuText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
    color: GLASS_INK,
  },
  styleMenuTextActive: {
    color: GLASS_PURPLE,
    fontWeight: "600",
  },
  placeEventWrap: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
  },
  eventBannerWrap: {
    position: "absolute",
    left: 16,
    right: 72,
    alignItems: "flex-start",
  },
  sosMutedBannerWrap: {
    position: "absolute",
    left: 16,
    right: 72,
    alignItems: "flex-start",
  },
  sosMutedBanner: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    backgroundColor: "rgba(254, 243, 199, 0.96)",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(217, 119, 6, 0.35)",
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 8,
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  sosMutedBannerMain: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 6,
  },
  sosMutedBannerText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#92400E",
    flexShrink: 1,
  },
  sosMutedBannerAction: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#B45309",
    marginLeft: 2,
  },
  sosMutedBannerClose: {
    marginLeft: 6,
    padding: 2,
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
  permissionPill: {
    position: "absolute",
    right: 16,
  },
  permissionPillText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK_ON_PURPLE,
  },
  bottomBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  bottomFilterWrap: {
    marginLeft: "auto",
    zIndex: 5,
  },
  eventCardWrap: {
    position: "absolute",
    left: 16,
    right: 16,
  },
  bottomPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  sosText: {
    fontSize: 14,
    fontWeight: "700",
    color: BUTTON_INK_ROSE,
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
