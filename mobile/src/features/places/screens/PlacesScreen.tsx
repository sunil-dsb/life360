import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Map, Camera, Marker, GeoJSONSource, Layer, type MapRef } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Location from "expo-location";
import Animated, {
  Easing,
  SlideInDown,
  SlideOutUp,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { APP_CONFIG } from "@/lib/config";
import { createPlace, deletePlace, updatePlace, type PlaceDto } from "../services/places";
import { getCircle } from "@/features/circles/services/circles";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useClusterFanController } from "@/features/locations/hooks/useClusterFanController";
import { useReverseGeocode } from "@/features/locations/hooks/useReverseGeocode";
import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import {
  circlePolygon,
  haversineMeters,
  iconForKind,
  isWithinRadius,
  placeKindFromName,
} from "@/features/locations/utils/geo";
import {
  MemberClusterPin,
  MemberPin,
  PinFanOverlay,
} from "@/features/locations/components";
import { PlaceCircles, PlaceMarkers } from "../components/PlaceLayers";
import { PlaceSearchBar } from "../components/PlaceSearchBar";
import { RadiusSlider, normalizeRadius } from "../components/RadiusSlider";
import { PlacesHeader, PLACES_HEADER_HEIGHT } from "../components/PlacesHeader";
import { usePlaceSearch } from "../hooks/usePlaceSearch";
import type { PlaceSearchResult } from "../services/placeSearch";
import { getCircleId } from "@/lib/db";
import {
  Collapsible,
  ContentSwap,
  GlassButton,
  GlassSurface,
  GlassTextField,
  Skeleton,
  SkeletonGroup,
  showDialog,
  useKeyboardOverlap,
} from "@/shared/components";
import { MOTION } from "@/shared/motion/tokens";
import {
  BUTTON_ACCENT_PURPLE,
  BUTTON_INK_DARK,
  elevatedButtonStyle,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  glassSheet,
  handleDot,
} from "@/shared/theme/glass";

type PlaceRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy?: string | null;
  createdAt?: string;
  assignedToAll: boolean;
  assignedMemberIds: string[];
};

type AssignableMember = {
  userId: string;
  displayName: string | null;
  avatarUrl?: string | null;
};

type Coords = { lat: number; lng: number };
type Mode = "list" | "detail" | "wizard";
type WizardStep = 1 | 2 | 3 | 4;

/** Plain-language size bands. The slider gives the exact metres; these words
 *  help people judge what the radius means in everyday terms. */
function radiusTier(radiusMeters: number): { title: string; subtitle: string } {
  if (radiusMeters <= 125) {
    return { title: "Just this spot", subtitle: "A home, a shop, a gate" };
  }
  if (radiusMeters <= 300) {
    return { title: "Around here", subtitle: "Best for most places" };
  }
  return { title: "Large area", subtitle: "A school, a park, a campus" };
}

const NAME_PRESETS: { label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { label: "Home", icon: "home-outline" },
  { label: "School", icon: "school-outline" },
  { label: "Work", icon: "briefcase-outline" },
  { label: "Other", icon: "location-outline" },
];

/** Crisp opaque lavender surface so the map never bleeds through the
 *  places sheet and flat rows remain sharply legible. */
const PLACES_SHEET_WASH = "#ECE9F5";

function sizeLabel(radiusMeters: number): string {
  return `${radiusTier(radiusMeters).title} · ${radiusMeters}m`;
}

function toRow(dto: PlaceDto): PlaceRow {
  return {
    id: dto.id,
    name: dto.name,
    lat: dto.lat,
    lng: dto.lng,
    radiusMeters: dto.radiusMeters,
    createdBy: dto.createdBy ?? null,
    createdAt: dto.createdAt,
    assignedToAll: dto.assignedToAll !== false,
    assignedMemberIds: Array.isArray(dto.assignedMemberIds) ? dto.assignedMemberIds : [],
  };
}

function round5(value: number): number {
  return Number(value.toFixed(5));
}

/**
 * True only for a real finger-driven map move. MapLibre reports programmatic
 * camera animations (flyTo to a place, search result, or "My location") as
 * `userInteraction` on Android with `animated` set; on iOS programmatic moves
 * report `userInteraction: false` (and in-flight changes always report
 * `animated: false`). Without this filter, moving the camera on its own
 * overwrote `draftCoords`, which both nudged the pin and made the wizard
 * believe the user had edited the place.
 */
function isUserMapGesture(event: { userInteraction: boolean; animated: boolean }): boolean {
  return event.userInteraction && (Platform.OS === "ios" || !event.animated);
}

/** Comparable snapshot of the wizard draft, used to detect unsaved changes. */
function draftSnapshot(
  name: string,
  coords: Coords | null,
  radius: number,
  assignedToAll: boolean,
  memberIds: string[]
): string {
  return JSON.stringify({
    name: name.trim(),
    lat: coords ? round5(coords.lat) : null,
    lng: coords ? round5(coords.lng) : null,
    radius,
    assignedToAll: assignedToAll ? true : false,
    memberIds: assignedToAll ? [] : [...memberIds].sort(),
  });
}

function validMemberCoords(member: any): Coords | null {
  if (!member || typeof member.lat !== "number" || typeof member.lng !== "number") return null;
  if (!Number.isFinite(member.lat) || !Number.isFinite(member.lng)) return null;
  if (member.lat === 0 || member.lng === 0) return null;
  return { lat: member.lat, lng: member.lng };
}

function isValidCoords(coords: { lat?: number | null; lng?: number | null } | null | undefined): boolean {
  return (
    !!coords &&
    typeof coords.lat === "number" &&
    typeof coords.lng === "number" &&
    Number.isFinite(coords.lat) &&
    Number.isFinite(coords.lng) &&
    coords.lat !== 0 &&
    coords.lng !== 0
  );
}

/** Secondary pill with a solid fill so it stays visible on the white panel
 *  (the glass secondary wash is nearly invisible on white). */
function SecondaryPillButton(props: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  style?: ViewStyle;
  accessibilityLabel?: string;
  loading?: boolean;
  disabled?: boolean;
}) {
  const isDisabled = Boolean(props.disabled || props.loading);
  return (
    <TouchableOpacity
      style={[
        styles.secondaryPill,
        props.style,
        isDisabled && styles.secondaryPillDisabled,
      ]}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: isDisabled, busy: Boolean(props.loading) }}
      disabled={isDisabled}
      onPress={props.onPress}
    >
      {props.loading ? (
        <ActivityIndicator size="small" color={GLASS_INK} style={styles.secondaryPillIcon} />
      ) : (
        props.icon && (
          <Ionicons name={props.icon} size={18} color={BUTTON_ACCENT_PURPLE} style={styles.secondaryPillIcon} />
        )
      )}
      <Text style={styles.secondaryPillText}>{props.label}</Text>
    </TouchableOpacity>
  );
}

/**
 * Wizard draft circle. The radius shown on the map eases smoothly between
 * sizes (700ms ease-in-out) instead of jumping, and a new jump mid-animation
 * redirects from wherever the circle currently is. During a slider drag the
 * follow-through shortens to 140ms so the circle tracks the thumb closely.
 * The logical size used for saving is always `targetRadius`; this only
 * animates the drawing. With system reduce-motion on, the circle snaps
 * instantly.
 */
function AnimatedDraftCircle(props: { lat: number; lng: number; targetRadius: number }) {
  const [displayedRadius, setDisplayedRadius] = useState(props.targetRadius);
  const reduceMotion = useReduceMotionEnabled();
  const displayedRef = useRef(props.targetRadius);
  const rafRef = useRef<number | null>(null);
  const lastTargetAtRef = useRef(0);

  useEffect(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (reduceMotion) {
      // The render below derives the shown radius directly from the target
      // while reduce-motion is on; just keep the animation start value in
      // sync for when it turns off again.
      displayedRef.current = props.targetRadius;
      return;
    }
    const from = displayedRef.current;
    const to = props.targetRadius;
    if (from === to) return;
    const now = Date.now();
    const rapid = now - lastTargetAtRef.current < 450;
    lastTargetAtRef.current = now;
    const duration = rapid ? 140 : 700;
    const startedAt = Date.now();
    const tick = () => {
      const t = Math.min((Date.now() - startedAt) / duration, 1);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const value = from + (to - from) * eased;
      displayedRef.current = value;
      setDisplayedRadius(value);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [props.targetRadius, reduceMotion]);

  const shownRadius = reduceMotion ? props.targetRadius : displayedRadius;

  return (
    <GeoJSONSource
      id="draft-circle"
      data={circlePolygon(props.lat, props.lng, shownRadius)}
    >
      <Layer
        type="fill"
        id="draft-circle-fill"
        source="draft-circle"
        paint={{ "fill-color": "#8B5CF6", "fill-opacity": 0.26 }}
      />
    </GeoJSONSource>
  );
}

/**
 * Horizontal slide transition between wizard steps. The outgoing step
 * slides a full 65% of the screen width out to the side opposite the
 * direction of travel while fading, then the incoming step slides in from
 * the opposite side. (Reanimated's FadeInRight/FadeOutLeft presets only
 * travel 25px, so they read as a plain fade. This manual version is a
 * real slide.) Direction is derived from the step numbers, so rapid
 * Next/Back taps retarget smoothly from the current position. With
 * reduce-motion on, steps swap instantly.
 */
function StepSlideTransition(props: {
  step: WizardStep;
  reduceMotion: boolean;
  children: (step: WizardStep) => React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const [displayedStep, setDisplayedStep] = useState(props.step);
  const [pendingEnter, setPendingEnter] = useState<{
    step: WizardStep;
    enterX: number;
  } | null>(null);
  const prevStepRef = useRef(props.step);
  const translateX = useSharedValue(0);
  const opacity = useSharedValue(1);

  // Runs after the new step has committed. Only then move it to the entering
  // edge and slide in; doing this inside the exit callback animated the OLD
  // step back in before React swapped the content.
  const finishExit = useCallback((toStep: WizardStep, enterX: number) => {
    setPendingEnter({ step: toStep, enterX });
    setDisplayedStep(toStep);
  }, []);

  useEffect(() => {
    const fromStep = prevStepRef.current;
    const toStep = props.step;
    if (fromStep === toStep) return;

    prevStepRef.current = toStep;
    setPendingEnter(null);

    if (props.reduceMotion) {
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = 0;
      opacity.value = 1;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDisplayedStep(toStep);
      return;
    }

    const forward = toStep > fromStep;
    const travel = Math.round(width * 0.65);
    const exitX = forward ? -travel : travel;
    const enterX = -exitX;

    translateX.value = withTiming(
      exitX,
      { duration: 180, easing: Easing.in(Easing.ease) },
      (finished) => {
        if (finished) {
          scheduleOnRN(finishExit, toStep, enterX);
        }
      }
    );
    opacity.value = withTiming(0, { duration: 180, easing: Easing.in(Easing.ease) });

    return () => {
      cancelAnimation(translateX);
      cancelAnimation(opacity);
    };
  }, [props.step, props.reduceMotion, width, translateX, opacity, finishExit]);

  useEffect(() => {
    if (!pendingEnter || pendingEnter.step !== displayedStep) return;
    // eslint-disable-next-line react-hooks/immutability
    translateX.value = pendingEnter.enterX;
    // eslint-disable-next-line react-hooks/immutability
    opacity.value = 0;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingEnter(null);
    translateX.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.ease) });
    opacity.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.ease) });
  }, [displayedStep, pendingEnter, translateX, opacity]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={[styles.stepAnimWrap, animatedStyle]}>
      {props.children(displayedStep)}
    </Animated.View>
  );
}

function PlaceRowSkeleton() {
  return (
    <View style={styles.placeSkeletonRow}>
      <Skeleton width={44} height={44} radius={22} />
      <View style={styles.placeSkeletonText}>
        <Skeleton width={122} height={16} radius={5} />
        <Skeleton
          width={92}
          height={13}
          radius={5}
          style={styles.skeletonGap}
        />
        <Skeleton
          width={146}
          height={12}
          radius={5}
          style={styles.skeletonGapSmall}
        />
        <Skeleton
          width={108}
          height={11}
          radius={5}
          style={styles.skeletonGapSmall}
        />
      </View>
      <Skeleton width={18} height={18} radius={9} />
    </View>
  );
}

function PlacesListSkeleton() {
  return (
    <>
      <SkeletonGroup style={styles.placeSkeletonList}>
        <PlaceRowSkeleton />
        <PlaceRowSkeleton />
      </SkeletonGroup>
      <View style={styles.flexSpacer} />
      <Skeleton width="100%" height={54} radius={999} />
    </>
  );
}

export default function PlacesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const { members } = useLocationStore();
  const currentUserId = useAuthStore((s) => s.userId);

  const [places, setPlaces] = useState<PlaceRow[]>([]);
  const [circleId, setCircleId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<Mode>("list");
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [listSearchQuery, setListSearchQuery] = useState("");

  // Wizard draft state
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  /** Step 2: true only when "Other" is picked (or the saved name is custom),
   *  which is the only case where the free-text name field is shown. */
  const [nameIsCustom, setNameIsCustom] = useState(false);
  /** Step 2 chip highlighted by the user in this wizard session. Starts
   *  null on every wizard open (add or edit) so no option is ever
   *  pre-selected; an existing place name is kept in draftName regardless. */
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  /** Inline Step 2 guidance shown when Next is tapped with no name yet. */
  const [nameError, setNameError] = useState<string | null>(null);
  const [draftCoords, setDraftCoords] = useState<Coords | null>(null);
  const [debouncedCoords, setDebouncedCoords] = useState<Coords | null>(null);
  const [draftRadius, setDraftRadius] = useState(150);
  const [draftAssignAll, setDraftAssignAll] = useState(true);
  const [draftMemberIds, setDraftMemberIds] = useState<string[]>([]);
  const [circleMembers, setCircleMembers] = useState<AssignableMember[]>([]);
  const [saving, setSaving] = useState(false);
  /** Step 1 "My location" search in progress (spinner + disabled button). */
  const [findingYou, setFindingYou] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  /** True while the Step 1 search input is active (results open, sheet hidden). */
  const [searchOpen, setSearchOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mapRef = useRef<MapRef | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapDragging, setMapDragging] = useState(false);

  const {
    results: searchResults,
    loading: searchLoading,
    error: searchError,
    hasSearched: searchHasSearched,
  } = usePlaceSearch({
    query: searchQuery,
    enabled: mode === "wizard" && wizardStep === 1 && searchOpen,
    biasLat: debouncedCoords?.lat ?? null,
    biasLng: debouncedCoords?.lng ?? null,
    mapRef,
    mapReady,
  });

  const [myCoords, setMyCoords] = useState<Coords | null>(null);
  const containerRef = useRef<React.ComponentRef<typeof View>>(null);
  const keyboardHeight = useKeyboardOverlap(containerRef);

  // Each wizard state gets a panel height that fits its content: Step 2
  // with the custom-name field is taller; Step 2 with a preset chip is
  // shorter (no dead void under the chips).
  const basePanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.44, 330), 440));
  const maxListSheetHeight = Math.max(360, windowHeight - insets.top - 84);
  const listPanelHeight =
    places.length >= 3
      ? Math.round(Math.min(Math.max(windowHeight * 0.68, 560), Math.min(620, maxListSheetHeight)))
      : places.length === 2
        ? Math.round(Math.min(Math.max(windowHeight * 0.56, 470), Math.min(520, maxListSheetHeight)))
        : places.length === 1
          ? Math.round(Math.min(Math.max(basePanelHeight + 48, 390), maxListSheetHeight))
          : basePanelHeight;
  const detailPanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.54, 410), 540));
  const step4PanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.48, 380), 460));
  const step3PanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.58, 460), 600));
  const step2CustomPanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.56, 440), 560));
  const step2PresetPanelHeight = Math.round(Math.min(Math.max(windowHeight * 0.4, 320), 400));
  const rawPanelHeight =
    mode === "list"
      ? listPanelHeight
      : mode === "detail"
        ? detailPanelHeight
        : mode === "wizard" && wizardStep === 4
          ? step4PanelHeight
          : mode === "wizard" && wizardStep === 3
            ? step3PanelHeight
            : mode === "wizard" && wizardStep === 2
              ? nameIsCustom
                ? step2CustomPanelHeight
                : step2PresetPanelHeight
              : basePanelHeight;
  const maxPanelHeightWithKeyboard =
    keyboardHeight > 0
      ? Math.max(240, windowHeight - keyboardHeight - insets.top - 72)
      : rawPanelHeight;
  const panelHeight = Math.min(rawPanelHeight, maxPanelHeightWithKeyboard);

  // Keep panel buttons clear of the gesture bar / home indicator with a
  // guaranteed empty strip: some Android devices report a ~0 inset for the
  // floating gesture pill, so never go below a 20dp inset floor. While the
  // keyboard is open it covers that area, so a plain padding is enough.
  const panelBottomPadding = keyboardHeight > 0 ? 16 : Math.max(insets.bottom, 20) + 16;

  // While the Step 1 search is active, slide the sheet out of the way so its
  // suggestions and the keyboard have room. It glides between heights (steps,
  // preset <-> Other), lifts smoothly over the keyboard on Step 2, and hides
  // for search instead of snapping. withTiming retargets from the current
  // value, so rapid transitions never jump.
  const reduceMotionPanel = useReduceMotionEnabled();
  const hidePanelForSearch = mode === "wizard" && wizardStep === 1 && searchOpen;
  const panelBottom = mode === "wizard" || mode === "list" ? keyboardHeight : 0;
  const targetPanelHeight = hidePanelForSearch ? 0 : panelHeight;
  const targetPanelBottom = hidePanelForSearch ? 0 : panelBottom;
  const searchListMaxHeight = Math.max(
    140,
    Math.min(
      340,
      windowHeight -
        keyboardHeight -
        (insets.top + 8 + PLACES_HEADER_HEIGHT + 8 + 50 + 20)
    )
  );
  const panelHeightAnim = useSharedValue(basePanelHeight);
  const panelBottomAnim = useSharedValue(0);
  const animatedPanelStyle = useAnimatedStyle(() => ({
    height: panelHeightAnim.value,
    bottom: panelBottomAnim.value,
  }));

  useEffect(() => {
    const easing = MOTION.easing.sheet;
    // Shared values are mutable by design in Reanimated; the compiler's
    // immutability rule cannot see that (same pattern as GlassSheet).
    // eslint-disable-next-line react-hooks/immutability
    panelHeightAnim.value = reduceMotionPanel
      ? targetPanelHeight
      : withTiming(targetPanelHeight, { duration: MOTION.duration.sheetIn, easing });
    // eslint-disable-next-line react-hooks/immutability
    panelBottomAnim.value = reduceMotionPanel
      ? targetPanelBottom
      : withTiming(targetPanelBottom, { duration: MOTION.duration.layout, easing });
  }, [
    targetPanelHeight,
    targetPanelBottom,
    reduceMotionPanel,
    panelHeightAnim,
    panelBottomAnim,
  ]);

  const cameraRef = useRef<React.ComponentRef<typeof Camera>>(null);
  const [selectedMemberFocus, setSelectedMemberFocus] = useState<{
    userId: string;
    seq: number;
  } | null>(null);
  const selectedMemberId = selectedMemberFocus?.userId ?? null;
  const [initialSnapshot, setInitialSnapshot] = useState<string>("");
  const didInitialFlyRef = useRef(false);

  // Live mirrors for async callbacks (e.g. a "My location" search finishing
  // after the user already moved to another step) so stale results are
  // never applied to the wrong screen.
  const modeRef = useRef(mode);
  const wizardStepRef = useRef(wizardStep);
  useEffect(() => {
    modeRef.current = mode;
    wizardStepRef.current = wizardStep;
  }, [mode, wizardStep]);

  const membersArray = Object.values(members).filter(Boolean);
  const renderableMembers = useMemo(
    () => Object.values(members).filter((m: any) => m && isValidCoords(m)),
    [members]
  );

  const handleSelectMember = useCallback((userId: string) => {
    setSelectedMemberFocus((prev) => ({ userId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const excludeFromGrouping = useMemo(
    () => (selectedMemberId ? new Set([selectedMemberId]) : undefined),
    [selectedMemberId],
  );

  const fanSafeInsets = useMemo(
    () => ({
      top: insets.top + 68,
      right: 16,
      bottom: panelHeight + 24,
      left: 16,
    }),
    [insets.top, panelHeight],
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
    members: renderableMembers,
    excludeUserIds: excludeFromGrouping,
    windowWidth,
    windowHeight,
    safeInsets: fanSafeInsets,
    enabled: mode !== "wizard",
    zoomPaddingBottom: panelHeight,
    onSelectMember: handleSelectMember,
  });

  const renderableMembersRef = useRef(renderableMembers);
  const panelHeightRef = useRef(panelHeight);
  useEffect(() => {
    renderableMembersRef.current = renderableMembers;
  }, [renderableMembers]);
  useEffect(() => {
    panelHeightRef.current = panelHeight;
  }, [panelHeight]);

  useEffect(() => {
    if (!selectedMemberFocus) return;
    const target = renderableMembersRef.current.find(
      (m: any) => m.userId === selectedMemberFocus.userId,
    );
    if (!target) return;
    let cancelled = false;
    void (async () => {
      const currentZoom = await mapRef.current?.getZoom().catch(() => null);
      if (cancelled) return;
      const targetZoom =
        currentZoom != null && Number.isFinite(currentZoom)
          ? Math.max(currentZoom, 15)
          : 15;
      cameraRef.current?.flyTo({
        center: [target.lng, target.lat],
        zoom: targetZoom,
        duration: 550,
        padding: { bottom: panelHeightRef.current },
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedMemberFocus]);

  const selectedPlace = places.find((p) => p.id === selectedPlaceId) ?? null;

  const defaultCenter: [number, number] = (() => {
    const self = currentUserId ? members[currentUserId] : undefined;
    const target =
      myCoords ?? validMemberCoords(self) ?? validMemberCoords(renderableMembers[0]) ?? places[0];
    if (target && isValidCoords(target)) return [target.lng, target.lat];
    return [77.209, 28.6139]; // fallback: New Delhi
  })();

  function flyToCoords(
    lat: number,
    lng: number,
    zoom = 15,
    paddingBottom = panelHeight
  ) {
    cameraRef.current?.flyTo({
      center: [lng, lat],
      zoom,
      duration: 650,
      padding: { bottom: paddingBottom },
    });
  }

  // ---- Loading -----------------------------------------------------------
  const loadCircle = useCallback(async () => {
    const savedCircleId = await getCircleId();
    if (!savedCircleId) {
      setLoadError("No circle found. Please go back and try again.");
      setInitialLoading(false);
      return;
    }
    setCircleId(savedCircleId);
    try {
      const circle = await getCircle(savedCircleId);
      if (circle?.places) {
        setPlaces(circle.places.map((p: any) => toRow(p as PlaceDto)));
        setMyRole(circle.callerRole === "admin" ? "admin" : "member");
      }
      if (circle?.members) {
        setCircleMembers(
          circle.members.map((m: any) => ({
            userId: m.userId,
            displayName: m.displayName ?? null,
            avatarUrl: m.avatarUrl ?? null,
          }))
        );
      }
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't load your places.");
    } finally {
      setInitialLoading(false);
    }
  }, []);

  // Reload on focus so assignment changes made on another device (including
  // losing access to a place) are reflected through RLS when returning here.
  useFocusEffect(
    useCallback(() => {
      void loadCircle();
    }, [loadCircle])
  );

  // My current GPS position (best effort). Used as the wizard starting
  // point and for the one-time initial camera flight.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== "granted") return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!cancelled) {
          setMyCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        }
      } catch {
        // Member locations from the store are the fallback.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // One-time flight to the member/places overview once data is available.
  useEffect(() => {
    if (didInitialFlyRef.current) return;
    const self = currentUserId ? members[currentUserId] : undefined;
    const target =
      myCoords ?? validMemberCoords(self) ?? validMemberCoords(renderableMembers[0]) ?? places[0];
    if (!target || !isValidCoords(target)) return;
    didInitialFlyRef.current = true;
    const t = setTimeout(() => flyToCoords(target.lat, target.lng, 14), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myCoords, members, places, currentUserId]);

  // ---- Addresses ---------------------------------------------------------
  const { address: detailAddress, loading: detailAddressLoading } = useReverseGeocode(
    mode === "detail" ? selectedPlace?.lat ?? null : null,
    mode === "detail" ? selectedPlace?.lng ?? null : null
  );

  // Debounce the wizard pin position before reverse-geocoding, so dragging
  // the map doesn't fire an address lookup on every frame.
  useEffect(() => {
    if (!draftCoords) return;
    const t = setTimeout(() => setDebouncedCoords(draftCoords), 600);
    return () => clearTimeout(t);
  }, [draftCoords]);

  const { address: wizardAddress, loading: wizardAddressLoading } = useReverseGeocode(
    mode === "wizard" ? debouncedCoords?.lat ?? null : null,
    mode === "wizard" ? debouncedCoords?.lng ?? null : null
  );

  const wizardPinMoved =
    !!draftCoords &&
    !!debouncedCoords &&
    haversineMeters(draftCoords.lat, draftCoords.lng, debouncedCoords.lat, debouncedCoords.lng) > 15;

  // ---- Helpers -----------------------------------------------------------
  function canManagePlace(place: PlaceRow): boolean {
    return myRole === "admin" || (place.createdBy != null && place.createdBy === currentUserId);
  }

  function addedLabel(place: PlaceRow): string {
    let creator = "Circle member";
    if (place.createdBy && place.createdBy === currentUserId) {
      creator = "You";
    } else if (place.createdBy) {
      creator =
        membersArray.find((m: any) => m.userId === place.createdBy)?.displayName ??
        "Circle member";
    }
    if (!place.createdAt) return `Added by ${creator}`;
    const date = new Date(place.createdAt).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    return `Added by ${creator} · ${date}`;
  }

  function memberName(userId: string): string {
    if (userId === currentUserId) return "You";
    const fromCircle = circleMembers.find((m) => m.userId === userId)?.displayName;
    if (fromCircle?.trim()) return fromCircle.trim();
    const fromStore = membersArray.find((m: any) => m.userId === userId)?.displayName;
    return fromStore?.trim() || "Circle member";
  }

  function assignmentNames(place: PlaceRow): string[] {
    return place.assignedMemberIds.map(memberName);
  }

  function assignmentLabel(place: PlaceRow): string {
    if (place.assignedToAll) return "Everyone";
    const names = assignmentNames(place);
    return names.length > 0 ? names.join(", ") : "No members";
  }

  function assignmentShort(place: PlaceRow): string {
    if (place.assignedToAll) return "Everyone";
    const names = assignmentNames(place);
    if (names.length === 0) return "No members";
    if (names.length <= 2) return names.join(", ");
    return `${names[0]} +${names.length - 1} more`;
  }

  function isAssignedToPlace(place: PlaceRow, userId: string | null | undefined): boolean {
    if (!userId) return false;
    return place.assignedToAll || place.assignedMemberIds.includes(userId);
  }

  function whoIsHere(place: PlaceRow): string[] {
    return renderableMembers
      .filter(
        (m: any) =>
          isAssignedToPlace(place, m.userId) &&
          m.status !== "offline" &&
          isWithinRadius(m.lat, m.lng, place.lat, place.lng, place.radiusMeters)
      )
      .map((m: any) => (m.userId === currentUserId ? "You" : m.displayName || "Circle member"));
  }

  function wizardStartCoords(): Coords | null {
    if (myCoords) return myCoords;
    const self = currentUserId ? members[currentUserId] : undefined;
    const selfCoords = validMemberCoords(self);
    if (selfCoords) return selfCoords;
    const firstMemberCoords = validMemberCoords(renderableMembers[0]);
    if (firstMemberCoords) return firstMemberCoords;
    const firstPlace = places[0];
    if (firstPlace) return { lat: firstPlace.lat, lng: firstPlace.lng };
    return null;
  }

  function openPlaceDetail(place: PlaceRow) {
    setError(null);
    setSelectedPlaceId(place.id);
    setMode("detail");
    flyToCoords(place.lat, place.lng, 15);
  }

  function goToList() {
    setMode("list");
    setSelectedPlaceId(null);
    setError(null);
  }

  // ---- Wizard -------------------------------------------------------------
  const isDirty =
    mode === "wizard" &&
    draftSnapshot(
      draftName,
      draftCoords,
      draftRadius,
      draftAssignAll,
      draftMemberIds
    ) !== initialSnapshot;

  function openAddWizard() {
    const start = wizardStartCoords();
    if (!start) {
      showDialog({
        icon: "location-outline",
        title: "We couldn't find your location",
        message:
          "Turn on location for SafeCordon, then try again. You can also open the main map first so your location loads.",
        confirmLabel: "OK",
        onConfirm: () => {},
        onCancel: () => {},
      });
      return;
    }
    Keyboard.dismiss();
    setSearchQuery("");
    setSearchOpen(false);
    setError(null);
    setEditingPlaceId(null);
    setDraftName("");
    setNameIsCustom(false);
    setNameError(null);
    setSelectedPreset(null);
    setDraftRadius(150);
    setDraftAssignAll(true);
    setDraftMemberIds(circleMembers.map((m) => m.userId));
    setDraftCoords(start);
    setDebouncedCoords(start);
    setWizardStep(1);
    setInitialSnapshot(draftSnapshot("", start, 150, true, []));
    setMode("wizard");
    flyToCoords(start.lat, start.lng, 16);
  }

  function editPressHandler(place: PlaceRow) {
    return () => {
      Keyboard.dismiss();
      setSearchQuery("");
      setSearchOpen(false);
      setError(null);
      setEditingPlaceId(place.id);
      setDraftName(place.name);
      setNameError(null);
      setSelectedPreset(null);
      setNameIsCustom(
        !NAME_PRESETS.some(
          (p) => p.label !== "Other" && p.label.toLowerCase() === place.name.trim().toLowerCase()
        )
      );
      const initialRadius = normalizeRadius(place.radiusMeters);
      setDraftRadius(initialRadius);
      const initialAssignAll = place.assignedToAll !== false;
      const initialMemberIds = initialAssignAll
        ? circleMembers.map((m) => m.userId)
        : place.assignedMemberIds.filter((id) =>
            circleMembers.some((m) => m.userId === id)
          );
      setDraftAssignAll(initialAssignAll);
      setDraftMemberIds(initialMemberIds);
      const coords = { lat: place.lat, lng: place.lng };
      setDraftCoords(coords);
      setDebouncedCoords(coords);
      setWizardStep(1);
      setInitialSnapshot(
        draftSnapshot(
          place.name,
          coords,
          initialRadius,
          initialAssignAll,
          initialMemberIds
        )
      );
      setMode("wizard");
      flyToCoords(place.lat, place.lng, 16);
    };
  }

  function closeWizard() {
    Keyboard.dismiss();
    setSearchQuery("");
    setSearchOpen(false);
    const wasEditingId = editingPlaceId;
    setEditingPlaceId(null);
    setDraftName("");
    setNameIsCustom(false);
    setNameError(null);
    setSelectedPreset(null);
    setDraftRadius(150);
    setDraftAssignAll(true);
    setDraftMemberIds([]);
    setDraftCoords(null);
    setDebouncedCoords(null);
    setWizardStep(1);
    setError(null);
    setInitialSnapshot("");
    if (wasEditingId) {
      setSelectedPlaceId(wasEditingId);
      setMode("detail");
      const place = places.find((p) => p.id === wasEditingId);
      if (place) flyToCoords(place.lat, place.lng, 15);
    } else {
      setMode("list");
      const start = wizardStartCoords();
      if (start) flyToCoords(start.lat, start.lng, 14);
    }
  }

  function requestCancelWizard() {
    if (!isDirty) {
      closeWizard();
      return;
    }
    showDialog({
      tone: "danger",
      icon: "alert-circle-outline",
      title: editingPlaceId ? "Discard your changes?" : "Discard this place?",
      message: editingPlaceId
        ? "You changed something but didn't save. Throw those changes away?"
        : "You started adding a place but didn't save it. Throw it away?",
      cancelLabel: "Keep editing",
      confirmLabel: "Discard",
      onConfirm: closeWizard,
    });
  }

  function wizardBack() {
    Keyboard.dismiss();
    setSearchOpen(false);
    if (wizardStep === 4) setWizardStep(3);
    else if (wizardStep === 3) setWizardStep(2);
    else if (wizardStep === 2) setWizardStep(1);
  }

  function wizardNext() {
    if (wizardStep === 1) {
      if (draftCoords) {
        Keyboard.dismiss();
        setSearchOpen(false);
        setWizardStep(2);
      }
      return;
    }
    if (wizardStep === 2) {
      if (!draftName.trim()) {
        // Reveal the field (if a preset was never tapped) and explain how
        // to continue instead of leaving a dead-looking disabled button.
        setNameIsCustom(true);
        setSelectedPreset("Other");
        setNameError("Type a name first, or tap Home, School or Work above.");
        return;
      }
      Keyboard.dismiss();
      setNameError(null);
      setWizardStep(3);
      return;
    }
    if (wizardStep === 3) {
      if (!draftAssignAll && draftMemberIds.length === 0) {
        setError("Pick at least one member for this place.");
        return;
      }
      setError(null);
      Keyboard.dismiss();
      setWizardStep(4);
    }
  }

  async function moveToMyLocation() {
    if (findingYou) return;
    // Immediate feedback: spinner + disabled button from the tap itself,
    // before the permission dialog or any GPS wait.
    setFindingYou(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        showDialog({
          icon: "location-outline",
          title: "Location is turned off",
          message: "Allow location for SafeCordon, or drag the map to place the pin instead.",
          confirmLabel: "OK",
          onConfirm: () => {},
          onCancel: () => {},
        });
        return;
      }
      const pos = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("location timeout")), 10000)
        ),
      ]);
      // The user may have left Step 1 while we waited. Never yank the pin
      // or camera from a later step with this late result.
      if (modeRef.current !== "wizard" || wizardStepRef.current !== 1) return;
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setMyCoords(coords);
      setDraftCoords(coords);
      setDebouncedCoords(coords);
      setSearchQuery("");
      setSearchOpen(false);
      Keyboard.dismiss();
      flyToCoords(coords.lat, coords.lng, 16);
    } catch {
      if (modeRef.current === "wizard" && wizardStepRef.current === 1) {
        showDialog({
          icon: "location-outline",
          title: "Couldn't find you",
          message:
            "We couldn't get your current location. Drag the map to place the pin, then try My location again.",
          confirmLabel: "OK",
          onConfirm: () => {},
          onCancel: () => {},
        });
      }
    } finally {
      setFindingYou(false);
    }
  }

  async function handleSavePlace() {
    if (!draftName.trim() || !circleId) return;
    if (!draftCoords) {
      setError("Move the map so the pin is on the place, then save.");
      return;
    }
    if (!draftAssignAll && draftMemberIds.length === 0) {
      setError("Pick at least one member for this place.");
      return;
    }
    const assignment = {
      assignedToAll: draftAssignAll,
      memberIds: draftAssignAll
        ? []
        : draftMemberIds.filter((id) => circleMembers.some((m) => m.userId === id)),
    };
    setSaving(true);
    setError(null);
    try {
      let saved: PlaceRow;
      if (editingPlaceId) {
        const result = await updatePlace(
          editingPlaceId,
          draftName.trim(),
          draftCoords.lat,
          draftCoords.lng,
          draftRadius,
          assignment
        );
        saved = toRow(result);
        setPlaces((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
      } else {
        const result = await createPlace(
          circleId,
          draftName.trim(),
          draftCoords.lat,
          draftCoords.lng,
          draftRadius,
          assignment
        );
        saved = toRow(result);
        setPlaces((prev) => [...prev, saved]);
      }
      setEditingPlaceId(null);
      setDraftName("");
      setNameIsCustom(false);
      setNameError(null);
      setSelectedPreset(null);
      setDraftRadius(150);
      setDraftAssignAll(true);
      setDraftMemberIds([]);
      setDraftCoords(null);
      setDebouncedCoords(null);
      setSearchQuery("");
      setSearchOpen(false);
      setWizardStep(1);
      setInitialSnapshot("");
      setSelectedPlaceId(saved.id);
      setMode("detail");
      flyToCoords(saved.lat, saved.lng, 15);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save this place. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function handleDeletePlace(place: PlaceRow) {
    showDialog({
      tone: "danger",
      icon: "trash-outline",
      title: `Remove "${place.name}"?`,
      message:
        "Your circle will no longer get arrival or leaving alerts for this place. This can't be undone.",
      cancelLabel: "Cancel",
      confirmLabel: "Remove place",
      onConfirm: async () => {
        setError(null);
        try {
          await deletePlace(place.id);
        } catch (e) {
          throw new Error(
            e instanceof Error ? e.message : "Couldn't remove this place. Please try again."
          );
        }
        setPlaces((prev) => prev.filter((p) => p.id !== place.id));
        setSelectedPlaceId(null);
        setMode("list");
      },
    });
  }

  // Hardware back: close search first, then wizard steps back -> cancel,
  // detail -> list, list -> exit. Scoped to screen focus so it never swallows
  // back gestures on routes pushed above Places.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (mode === "wizard" && wizardStep === 1 && searchOpen) {
          setSearchOpen(false);
          Keyboard.dismiss();
          return true;
        }
        if (mode === "wizard") {
          if (wizardStep > 1) {
            wizardBack();
          } else {
            requestCancelWizard();
          }
          return true;
        }
        if (mode === "detail") {
          goToList();
          return true;
        }
        if (mode === "list" && listSearchQuery.length > 0) {
          setListSearchQuery("");
          Keyboard.dismiss();
          return true;
        }
        return false;
      });
      return () => sub.remove();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      mode,
      wizardStep,
      draftName,
      draftCoords,
      draftRadius,
      draftAssignAll,
      draftMemberIds,
      editingPlaceId,
      searchOpen,
      listSearchQuery,
    ])
  );

  // If the OS hides the keyboard (back gesture, keyboard dismiss button),
  // leave search mode and restore the sheet while keeping any typed text.
  useEffect(() => {
    if (!(mode === "wizard" && wizardStep === 1 && searchOpen)) return;
    const sub = Keyboard.addListener("keyboardDidHide", () => {
      setSearchOpen(false);
    });
    return () => sub.remove();
  }, [mode, wizardStep, searchOpen]);

  // ---- Map layers ---------------------------------------------------------
  const selectedPlaceMapId = mode === "detail" ? selectedPlaceId : null;
  const visiblePlacesForCircles = places.filter(
    (p) => !(mode === "wizard" && editingPlaceId === p.id)
  );

  const draftCircle =
    mode === "wizard" &&
    draftCoords &&
    !(wizardStep === 1 && mapDragging) ? (
      <AnimatedDraftCircle lat={draftCoords.lat} lng={draftCoords.lng} targetRadius={draftRadius} />
    ) : null;

  const clusterMarkers =
    mode === "wizard"
      ? null
      : memberClusters.map((cluster) => (
          <MemberClusterPin
            key={cluster.id}
            id={cluster.id}
            lat={cluster.centerLngLat[1]}
            lng={cluster.centerLngLat[0]}
            members={cluster.members.map((m) => ({
              userId: m.userId,
              displayName: m.member.displayName ?? "",
              avatarUrl: m.member.avatarUrl ?? null,
            }))}
            onPress={() => handleClusterPress(cluster)}
          />
        ));

  const memberMarkers =
    mode === "wizard"
      ? null
      : groupedSingles.map((member: any) => (
          <MemberPin
            key={member.userId}
            userId={member.userId}
            lat={member.lat}
            lng={member.lng}
            initials={(member.displayName ?? member.userId ?? "?").charAt(0).toUpperCase()}
            displayName={member.displayName ?? ""}
            avatarUrl={member.avatarUrl ?? null}
            batteryLevel={member.batteryLevel ?? null}
            isCharging={member.isCharging ?? false}
            lastSeenAt={member.lastSeenAt ?? ""}
            isSelected={selectedMemberId === member.userId}
            mapRef={mapRef}
            onPress={() => {
              dismissFan();
              if (selectedMemberId === member.userId) {
                setSelectedMemberFocus(null);
                return;
              }
              handleSelectMember(member.userId);
            }}
          />
        ));

  const draftMarker =
    mode === "wizard" &&
    draftCoords &&
    !(wizardStep === 1 && mapDragging) ? (
      <Marker id="draft-pin" lngLat={[draftCoords.lng, draftCoords.lat]} anchor="bottom">
        <View style={styles.draftPinWrap} pointerEvents="none">
          <View style={styles.draftPin}>
            <Ionicons name="location" size={24} color="#FFFFFF" />
          </View>
          <View style={styles.draftPinTail} />
        </View>
      </Marker>
    ) : null;

  // ---- Panel pieces -------------------------------------------------------
  const progressBars = (
    <View style={styles.progressRow}>
      {([1, 2, 3, 4] as WizardStep[]).map((step) => (
        <View
          key={step}
          style={[styles.progressBar, step <= wizardStep ? styles.progressBarActive : styles.progressBarIdle]}
        />
      ))}
    </View>
  );

  const errorBanner = (
    <Collapsible open={!!error}>
      {error ? (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle-outline" size={16} color={GLASS_RED} style={styles.errorIcon} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}
    </Collapsible>
  );

  function placeIconDisc(place: PlaceRow, large = false) {
    const iconName = iconForKind(placeKindFromName(place.name)) as keyof typeof Ionicons.glyphMap;
    return (
      <View style={[styles.iconDisc, large && styles.iconDiscLarge]}>
        <Ionicons name={iconName} size={large ? 24 : 20} color={GLASS_PURPLE} />
      </View>
    );
  }

  function renderListPanel() {
    const placesListState = initialLoading
      ? "loading"
      : loadError && places.length === 0
        ? "error"
        : places.length === 0
          ? "empty"
          : "ready";
    const normalizedQuery = listSearchQuery.trim().toLowerCase();
    const filteredPlaces =
      normalizedQuery.length === 0
        ? places
        : places.filter((item) => {
            const nameMatch = item.name.toLowerCase().includes(normalizedQuery);
            const assignedMatch = assignmentShort(item)
              .toLowerCase()
              .includes(normalizedQuery);
            return nameMatch || assignedMatch;
          });
    return (
      <View style={[styles.panelInner, { paddingBottom: panelBottomPadding }]}>
        <View style={styles.handle} />
        <View style={styles.panelHeaderRow}>
          <View style={styles.panelHeaderText}>
            <Text style={styles.panelTitle}>Your places</Text>
            <Text style={styles.panelSubtitle}>
              {places.length > 0
                ? "Tap a place to see it on the map"
                : "Places tell your circle when family arrives or leaves"}
            </Text>
          </View>
        </View>
        {errorBanner}

        <ContentSwap stateKey={placesListState} fill>
          {placesListState === "loading" ? (
            <PlacesListSkeleton />
          ) : placesListState === "error" && loadError ? (
            <View style={styles.centerFill}>
              <View style={styles.emptyIconDisc}>
                <Ionicons name="alert-circle-outline" size={28} color={GLASS_RED} />
              </View>
              <Text style={styles.emptyTitle}>Could not load places</Text>
              <Text style={styles.emptyBody}>{loadError}</Text>
              <GlassButton
                variant="secondary"
                height={48}
                radius={999}
                onPress={() => {
                  setLoadError(null);
                  setInitialLoading(true);
                  void loadCircle();
                }}
              >
                Try again
              </GlassButton>
            </View>
          ) : placesListState === "empty" ? (
            <View style={styles.centerFill}>
              <View style={styles.emptyIconDisc}>
                <Ionicons name="location-outline" size={30} color={GLASS_PURPLE} />
              </View>
              <Text style={styles.emptyTitle}>No places yet</Text>
              <Text style={styles.emptyBody}>
                Add Home or School so your family gets arrival alerts.
              </Text>
              <View style={styles.fullWidthBtn}>
                <GlassButton variant="primary" icon="add" height={54} radius={999} onPress={openAddWizard}>
                  Add a place
                </GlassButton>
              </View>
            </View>
          ) : (
            <>
            <View style={styles.listSearchBar}>
              <Ionicons
                name="search-outline"
                size={18}
                color={GLASS_INK_MUTED}
              />
              <TextInput
                value={listSearchQuery}
                onChangeText={setListSearchQuery}
                placeholder="Search saved places..."
                placeholderTextColor={GLASS_INK_MUTED}
                style={styles.listSearchInput}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                accessibilityLabel="Search saved places"
              />
              {listSearchQuery.length > 0 ? (
                <TouchableOpacity
                  hitSlop={8}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Clear place search"
                  onPress={() => setListSearchQuery("")}
                >
                  <Ionicons
                    name="close-circle"
                    size={18}
                    color={GLASS_INK_MUTED}
                  />
                </TouchableOpacity>
              ) : null}
            </View>
            <FlatList
              data={filteredPlaces}
              keyExtractor={(item) => item.id}
              style={styles.placeList}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              ItemSeparatorComponent={() => <View style={styles.listGap} />}
              ListEmptyComponent={
                <View style={styles.searchEmptyWrap}>
                  <Text style={styles.searchEmptyTitle}>
                    No places match &ldquo;{listSearchQuery.trim()}&rdquo;
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => setListSearchQuery("")}
                  >
                    <Text style={styles.searchEmptyClear}>Clear search</Text>
                  </TouchableOpacity>
                </View>
              }
              renderItem={({ item }: { item: PlaceRow }) => (
                <TouchableOpacity
                  style={styles.placeRow}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${item.name}`}
                  onPress={() => {
                    Keyboard.dismiss();
                    setError(null);
                    setListSearchQuery("");
                    setSelectedPlaceId(item.id);
                    setMode("detail");
                    // Event handler: map ref is only read on user press.
                    // eslint-disable-next-line react-hooks/refs
                    flyToCoords(item.lat, item.lng, 15);
                  }}
                >
                  {placeIconDisc(item)}
                  <View style={styles.placeRowText}>
                    <Text style={styles.placeRowName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.placeRowMeta}>{sizeLabel(item.radiusMeters)}</Text>
                    <Text style={styles.placeRowFor}>For {assignmentShort(item)}</Text>
                    <Text style={styles.placeRowAdded}>{addedLabel(item)}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
                </TouchableOpacity>
              )}
            />
            <GlassButton
              variant="primary"
              icon="add"
              height={54}
              radius={999}
              onPress={() => {
                Keyboard.dismiss();
                setListSearchQuery("");
                openAddWizard();
              }}
            >
              Add a place
            </GlassButton>
            </>
          )}
        </ContentSwap>
      </View>
    );
  }

  function renderDetailPanel() {
    if (!selectedPlace) return renderListPanel();
    const place = selectedPlace;
    const hereNames = whoIsHere(place);
    const manageable = canManagePlace(place);
    return (
      <View style={[styles.panelInner, { paddingBottom: panelBottomPadding }]}>
        <View style={styles.handle} />
        <TouchableOpacity
          style={styles.allPlacesRow}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Back to all places"
          onPress={goToList}
        >
          <Ionicons name="arrow-back" size={16} color={GLASS_PURPLE} />
          <Text style={styles.allPlacesText}>All places</Text>
        </TouchableOpacity>

        <View style={styles.detailHeaderRow}>
          {placeIconDisc(place, true)}
          <View style={styles.placeRowText}>
            <Text style={styles.detailName} numberOfLines={1}>
              {place.name}
            </Text>
            <Text style={styles.placeRowMeta}>{sizeLabel(place.radiusMeters)}</Text>
            <Text style={styles.placeRowAdded}>{addedLabel(place)}</Text>
          </View>
        </View>

        <View style={styles.infoBox}>
          <Ionicons name="location-outline" size={20} color={GLASS_PURPLE} style={styles.infoIcon} />
          <View style={styles.infoTextWrap}>
            <Text style={styles.infoLabel}>This place is at</Text>
            <Text style={styles.infoValue}>
              {detailAddressLoading
                ? "Finding address…"
                : detailAddress ?? "Address is not available for this pin"}
            </Text>
          </View>
        </View>

        <View style={styles.infoBox}>
          <Ionicons name="people-outline" size={20} color={GLASS_PURPLE} style={styles.infoIcon} />
          <View style={styles.infoTextWrap}>
            <Text style={styles.infoLabel}>Here now</Text>
            <Text style={styles.infoValue}>
              {hereNames.length > 0 ? hereNames.join(", ") : "No one here right now"}
            </Text>
          </View>
        </View>

        <View style={styles.infoBox}>
          <Ionicons name="person-add-outline" size={20} color={GLASS_PURPLE} style={styles.infoIcon} />
          <View style={styles.infoTextWrap}>
            <Text style={styles.infoLabel}>Assigned to</Text>
            <Text style={styles.infoValue}>{assignmentLabel(place)}</Text>
          </View>
        </View>

        {errorBanner}
        <View style={styles.flexSpacer} />

        {manageable ? (
          <View style={styles.buttonRow}>
            <GlassButton
              variant="primary"
              icon="pencil-outline"
              height={52}
              radius={999}
              fullWidth={false}
              style={styles.rowButton}
              onPress={editPressHandler(place)}
            >
              Edit place
            </GlassButton>
            <GlassButton
              variant="danger"
              icon="trash-outline"
              height={52}
              radius={999}
              fullWidth={false}
              style={styles.rowButton}
              onPress={() => handleDeletePlace(place)}
            >
              Remove
            </GlassButton>
          </View>
        ) : (
          <Text style={styles.viewOnlyText}>
            Only the person who added this place, or a circle admin, can change it.
          </Text>
        )}
      </View>
    );
  }

  function renderWizardStep1() {
    const findingAddress = wizardAddressLoading || wizardPinMoved;
    return (
      <>
        <Text style={styles.wizardTitle}>Where is it?</Text>
        <Text style={styles.wizardSubtitle}>
          Search for a place, or drag the map until the big pin is on it, like your front door.
        </Text>
        <View style={styles.infoBox}>
          <Ionicons name="location-outline" size={20} color={GLASS_PURPLE} style={styles.infoIcon} />
          <View style={styles.infoTextWrap}>
            <Text style={styles.infoLabel}>The pin is at</Text>
            <Text style={styles.infoValue}>
              {findingAddress
                ? "Finding address…"
                : wizardAddress ?? "Keep moving the pin until an address appears"}
            </Text>
          </View>
          {findingAddress && <ActivityIndicator size="small" color={GLASS_PURPLE} />}
        </View>
        <Text style={styles.wizardTip}>Tip: spread two fingers on the map to zoom in for an exact pin.</Text>
        <View style={styles.flexSpacer} />
        <View style={styles.buttonRow}>
          <SecondaryPillButton
            icon="locate-outline"
            label={findingYou ? "Finding you…" : "My location"}
            loading={findingYou}
            disabled={findingYou}
            style={styles.rowButton}
            onPress={() => void moveToMyLocation()}
          />
          <GlassButton
            variant="primary"
            height={54}
            radius={999}
            fullWidth={false}
            style={styles.rowButtonWide}
            disabled={!draftCoords}
            onPress={wizardNext}
          >
            Next: Name it
          </GlassButton>
        </View>
      </>
    );
  }

  function renderWizardStep2() {
    return (
      <>
        <Text style={styles.wizardTitle}>What is this place called?</Text>
        <Text style={styles.wizardSubtitle}>Your circle will see this name on the map.</Text>
        <ScrollView style={styles.stepScroll} showsVerticalScrollIndicator={false}>
        <View style={styles.chipRow}>
          {NAME_PRESETS.map((preset) => {
            const isSelected = selectedPreset === preset.label;
            return (
              <TouchableOpacity
                key={preset.label}
                style={[styles.nameChip, isSelected && styles.nameChipSelected]}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Name it ${preset.label}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => {
                  setNameError(null);
                  setSelectedPreset(preset.label);
                  if (preset.label === "Other") {
                    setNameIsCustom(true);
                    // Fresh field when switching to Other; keep typed text
                    // when Other is already selected.
                    if (!nameIsCustom) setDraftName("");
                  } else {
                    setNameIsCustom(false);
                    setDraftName(preset.label);
                  }
                }}
              >
                <Ionicons
                  name={preset.icon}
                  size={16}
                  color={isSelected ? "#FFFFFF" : GLASS_PURPLE}
                  style={styles.chipIcon}
                />
                <Text style={[styles.nameChipText, isSelected && styles.nameChipTextSelected]}>
                  {preset.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {nameIsCustom && (
          <Animated.View
            entering={reduceMotionPanel ? undefined : SlideInDown.duration(200)}
            exiting={reduceMotionPanel ? undefined : SlideOutUp.duration(150)}
          >
            <GlassTextField
              label="Place name"
              icon="location-outline"
              placeholder="Type the place name…"
              value={draftName}
              onChangeText={(text) => {
                setDraftName(text);
                if (nameError) setNameError(null);
              }}
              autoCapitalize="words"
              autoFocus
              maxLength={50}
              returnKeyType="done"
              onSubmitEditing={wizardNext}
              helper="Keep it short and clear. Like Home or School."
            />
          </Animated.View>
        )}
        {nameError && <Text style={styles.fieldError}>{nameError}</Text>}
        </ScrollView>
        <View style={styles.buttonRow}>
          <SecondaryPillButton label="Back" style={styles.rowButton} onPress={wizardBack} />
          <GlassButton
            variant="primary"
            height={54}
            radius={999}
            fullWidth={false}
            style={styles.rowButtonWide}
            onPress={wizardNext}
          >
            Next: Members
          </GlassButton>
        </View>
      </>
    );
  }

  function renderWizardStep3() {
    const allMemberIds = circleMembers.map((m) => m.userId);
    const selectedCount = draftAssignAll ? allMemberIds.length : draftMemberIds.length;
    const canContinue = draftAssignAll || selectedCount > 0;
    const selectAll = () => {
      setError(null);
      setDraftAssignAll(true);
      setDraftMemberIds(allMemberIds);
    };
    const toggleMember = (userId: string) => {
      setError(null);
      if (draftAssignAll) {
        setDraftAssignAll(false);
        setDraftMemberIds(allMemberIds.filter((id) => id !== userId));
        return;
      }
      setDraftMemberIds((prev) =>
        prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
      );
    };

    return (
      <>
        <Text style={styles.wizardTitle}>Who is this place for?</Text>
        <Text style={styles.wizardSubtitle}>
          Choose who this place belongs to. Only assigned members trigger arrival and
          leaving alerts.
        </Text>
        <ScrollView style={styles.stepScroll} showsVerticalScrollIndicator={false}>
          <TouchableOpacity
            style={[styles.memberRow, draftAssignAll && styles.memberRowSelected]}
            activeOpacity={0.75}
            accessibilityRole="checkbox"
            accessibilityLabel="Assign to all members"
            accessibilityState={{ checked: draftAssignAll }}
            onPress={selectAll}
          >
            <View
              style={[
                styles.memberCheck,
                draftAssignAll && styles.memberCheckSelected,
              ]}
            >
              {draftAssignAll ? (
                <Ionicons name="checkmark" size={14} color="#FFFFFF" />
              ) : null}
            </View>
            <View style={styles.memberAvatar}>
              <Ionicons name="people" size={19} color={GLASS_PURPLE} />
            </View>
            <View style={styles.memberRowText}>
              <Text style={styles.memberRowName}>All members</Text>
              <Text style={styles.memberRowMeta}>Includes people who join later</Text>
            </View>
          </TouchableOpacity>

          {circleMembers.map((member) => {
            const checked =
              draftAssignAll || draftMemberIds.includes(member.userId);
            const name = member.displayName?.trim() || "Circle member";
            const initial = name.charAt(0).toUpperCase();
            return (
              <TouchableOpacity
                key={member.userId}
                style={[styles.memberRow, checked && styles.memberRowSelected]}
                activeOpacity={0.75}
                accessibilityRole="checkbox"
                accessibilityLabel={`Assign to ${name}`}
                accessibilityState={{ checked }}
                onPress={() => toggleMember(member.userId)}
              >
                <View
                  style={[
                    styles.memberCheck,
                    checked && styles.memberCheckSelected,
                  ]}
                >
                  {checked ? (
                    <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                  ) : null}
                </View>
                <View style={styles.memberAvatar}>
                  <Text style={styles.memberAvatarInitial}>{initial}</Text>
                </View>
                <View style={styles.memberRowText}>
                  <Text style={styles.memberRowName} numberOfLines={1}>
                    {name}
                  </Text>
                  {member.userId === currentUserId ? (
                    <Text style={styles.memberRowMeta}>You</Text>
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        <Text
          style={[
            styles.assignmentHint,
            !canContinue && styles.assignmentHintError,
          ]}
        >
          {draftAssignAll
            ? "Everyone in the circle is assigned."
            : selectedCount === 0
              ? "Pick at least one member."
              : `${selectedCount} member${selectedCount === 1 ? "" : "s"} selected.`}
        </Text>
        <View style={styles.buttonRow}>
          <SecondaryPillButton label="Back" style={styles.rowButton} onPress={wizardBack} />
          <GlassButton
            variant="primary"
            height={54}
            radius={999}
            fullWidth={false}
            style={styles.rowButtonWide}
            disabled={!canContinue}
            onPress={wizardNext}
          >
            Next: Size
          </GlassButton>
        </View>
      </>
    );
  }

  function renderWizardStep4() {
    const tier = radiusTier(draftRadius);
    return (
      <>
        <Text style={styles.wizardTitle}>How big is it?</Text>
        <Text style={styles.wizardSubtitle}>
          We alert the people assigned to this place when they arrive or leave.
        </Text>
        <View style={styles.radiusCard}>
          <View style={styles.radiusSummaryRow}>
            <View style={styles.radiusSummaryText}>
              <Text style={styles.radiusTierTitle}>{tier.title}</Text>
              <Text style={styles.radiusTierSubtitle}>{tier.subtitle}</Text>
            </View>
            <Text style={styles.radiusValue}>{draftRadius} m</Text>
          </View>
          <RadiusSlider
            value={draftRadius}
            onChange={setDraftRadius}
            accessibilityLabel="How big the place is"
          />
        </View>
        <View style={styles.flexSpacer} />
        <View style={styles.buttonRow}>
          <SecondaryPillButton label="Back" style={styles.rowButton} onPress={wizardBack} />
          <GlassButton
            variant="primary"
            height={54}
            radius={999}
            fullWidth={false}
            style={styles.rowButtonWide}
            loading={saving}
            disabled={
              saving ||
              !draftName.trim() ||
              !draftCoords ||
              !circleId ||
              (!draftAssignAll && draftMemberIds.length === 0)
            }
            onPress={() => void handleSavePlace()}
          >
            {saving ? "Saving…" : editingPlaceId ? "Save changes" : "Save place"}
          </GlassButton>
        </View>
      </>
    );
  }

  function renderWizardPanel() {
    return (
      <View style={[styles.panelInner, { paddingBottom: panelBottomPadding }]}>
        <View style={styles.handle} />
        {progressBars}
        {errorBanner}
        <StepSlideTransition step={wizardStep} reduceMotion={reduceMotionPanel}>
          {(step) =>
            step === 1
              ? renderWizardStep1()
              : step === 2
                ? renderWizardStep2()
                : step === 3
                  ? renderWizardStep3()
                  : renderWizardStep4()
          }
        </StepSlideTransition>
      </View>
    );
  }

  // ---- Search ---------------------------------------------------------------
  function closeSearch() {
    setSearchOpen(false);
    Keyboard.dismiss();
  }

  function handleSelectSearchResult(result: PlaceSearchResult) {
    const coords = { lat: result.lat, lng: result.lng };
    setSearchQuery(result.name);
    setDraftCoords(coords);
    setDebouncedCoords(coords);
    closeSearch();
    flyToCoords(result.lat, result.lng, 17, basePanelHeight);
  }

  function handleSearchSubmit() {
    if (searchResults.length > 0) {
      handleSelectSearchResult(searchResults[0]);
      return;
    }
    Keyboard.dismiss();
  }

  // ---- Header ---------------------------------------------------------------
  const headerTitle =
    mode === "wizard" ? (editingPlaceId ? "Edit place" : "Add a place") : "Places";
  const stepName =
    wizardStep === 1
      ? "Place it"
      : wizardStep === 2
        ? "Name it"
        : wizardStep === 3
          ? "Members"
          : "Size";
  const headerSubtitle =
    mode === "wizard"
      ? `Step ${wizardStep} of 4 · ${stepName}`
      : mode === "detail"
        ? "Place details"
        : "Your circle's saved places";
  const showHeaderBack = !(mode === "wizard" && wizardStep === 1);
  const headerBackLabel =
    mode === "wizard"
      ? "Go back one step"
      : mode === "detail"
        ? "Back to all places"
        : "Back";
  const onHeaderBackPress = () => {
    if (mode === "wizard") wizardBack();
    else if (mode === "detail") goToList();
    else router.back();
  };
  const headerTop = insets.top + 8;
  const searchTop = headerTop + PLACES_HEADER_HEIGHT + 8;

  return (
    <View ref={containerRef} style={styles.container}>
      <StatusBar style="dark" />

      <Map
        ref={mapRef}
        style={styles.mapFill}
        mapStyle={APP_CONFIG.mapStyleUrl}
        logo={false}
        compass={false}
        attribution
        onDidFinishLoadingMap={() => setMapReady(true)}
        onRegionWillChange={(event) => {
          if (
            mode === "wizard" &&
            wizardStep === 1 &&
            event.nativeEvent.userInteraction &&
            isUserMapGesture(event.nativeEvent)
          ) {
            setMapDragging(true);
          }
          onFanRegionWillChange(event.nativeEvent.userInteraction);
        }}
        onRegionIsChanging={(event) => {
          const userInteracting = event.nativeEvent.userInteraction;
          onFanRegionIsChanging(userInteracting);
          if (mode !== "wizard" || wizardStep !== 1) return;
          // Only real map drags move the pin. Programmatic flights are
          // already reflected in draftCoords by the code that starts them.
          if (!isUserMapGesture(event.nativeEvent)) return;
          if (!mapDragging) setMapDragging(true);
          if (searchOpen || searchQuery.length > 0) {
            setSearchQuery("");
            setSearchOpen(false);
            Keyboard.dismiss();
          }
          // Do not setDraftCoords per frame: the fixed centre pin is rendered
          // in screen space while dragging, and coordinates are committed once
          // when the gesture settles in onRegionDidChange.
        }}
        onRegionDidChange={(event) => {
          onFanRegionDidChange();
          if (mapDragging) setMapDragging(false);
          if (mode !== "wizard" || wizardStep !== 1) return;
          const [lng, lat] = event.nativeEvent.center ?? [];
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          setDraftCoords((prev) => {
            if (prev && haversineMeters(prev.lat, prev.lng, lat, lng) < 1) return prev;
            return { lat, lng };
          });
        }}
        onPress={() => {
          if (mode === "wizard" && wizardStep === 1 && searchOpen) {
            closeSearch();
          }
          if (!dismissFan()) {
            setSelectedMemberFocus(null);
          }
        }}
      >
        <Camera
          ref={cameraRef}
          minZoom={APP_CONFIG.minMapZoom}
          maxZoom={APP_CONFIG.maxMapZoom}
          initialViewState={{ center: defaultCenter, zoom: 14 }}
        />
        <PlaceCircles
          places={visiblePlacesForCircles}
          selectedPlaceId={selectedPlaceMapId}
        />
        {draftCircle}
        {clusterMarkers}
        {memberMarkers}
        {mode === "wizard" ? null : (
          <PlaceMarkers
            places={places}
            selectedPlaceId={selectedPlaceMapId}
            onPlacePress={(place) => {
              const full = places.find((p) => p.id === place.id);
              if (full) openPlaceDetail(full);
            }}
          />
        )}
        {draftMarker}
      </Map>

      {/* Screen-space pick pin while dragging: glued to the visual centre, so
          it never lags behind the map waiting for a JS state round-trip. */}
      {mode === "wizard" && wizardStep === 1 && mapDragging ? (
        <View
          pointerEvents="none"
          style={[
            styles.dragPinOverlay,
            {
              left: windowWidth / 2 - 26,
              top: Math.max(
                headerTop + PLACES_HEADER_HEIGHT + 24,
                (windowHeight - panelHeight) / 2 - 61
              ),
            },
          ]}
        >
          <View style={styles.draftPin}>
            <Ionicons name="location" size={24} color="#FFFFFF" />
          </View>
          <View style={styles.draftPinTail} />
        </View>
      ) : null}

      {activeFan && mode !== "wizard" && (
        <PinFanOverlay
          key={activeFan.openId}
          spotPoint={activeFan.spotPoint}
          ringRadius={activeFan.ringRadius}
          items={activeFan.items}
          closing={activeFan.closing}
          reduceMotion={fanReduceMotion}
          selectedUserId={selectedMemberId}
          onSelectMember={handleSelectFromFan}
          onDismiss={dismissFan}
          onCloseAnimationEnd={handleCloseAnimationEnd}
        />
      )}

      {/* Compact frosted header: title + step subtitle, quiet Cancel, back
          chevron only when there is somewhere to go back to. */}
      <PlacesHeader
        top={headerTop}
        title={headerTitle}
        subtitle={headerSubtitle}
        showBack={showHeaderBack}
        onBack={onHeaderBackPress}
        backAccessibilityLabel={headerBackLabel}
        onCancel={mode === "wizard" ? requestCancelWizard : undefined}
        cancelAccessibilityLabel="Cancel"
      />

      {/* Step 1 place/address search sits directly below the header. */}
      {mode === "wizard" && wizardStep === 1 ? (
        <View
          style={[styles.searchOverlay, { top: searchTop }]}
          pointerEvents="box-none"
        >
          <PlaceSearchBar
            value={searchQuery}
            active={searchOpen}
            results={searchResults}
            loading={searchLoading}
            error={searchError}
            hasSearched={searchHasSearched}
            maxListHeight={searchListMaxHeight}
            onChangeText={setSearchQuery}
            onFocus={() => setSearchOpen(true)}
            onClear={() => setSearchQuery("")}
            onSubmit={handleSearchSubmit}
            onSelect={handleSelectSearchResult}
          />
        </View>
      ) : null}

      {/* Bottom panel: list / detail / wizard share this sheet. The wrapper
          animates height/bottom so step changes, keyboard lift, and hiding
          during search glide instead of snapping. */}
      <Animated.View
        style={[styles.panelWrap, animatedPanelStyle]}
        pointerEvents={hidePanelForSearch ? "none" : "auto"}
      >
        <GlassSurface
          style={[styles.panelFill, glassSheet(), { backgroundColor: PLACES_SHEET_WASH }]}
          washColor={PLACES_SHEET_WASH}
        >
          {mode === "list"
            ? renderListPanel()
            : mode === "detail"
              ? renderDetailPanel()
              : renderWizardPanel()}
        </GlassSurface>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  mapFill: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },

  // Search (Step 1 only)
  searchOverlay: {
    position: "absolute",
    left: 14,
    right: 14,
    zIndex: 30,
  },

  // Map pins
  draftPinWrap: {
    alignItems: "center",
  },
  dragPinOverlay: {
    position: "absolute",
    alignItems: "center",
    zIndex: 20,
  },
  draftPin: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  draftPinTail: {
    width: 0,
    height: 0,
    marginTop: -3,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderTopWidth: 12,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: GLASS_PURPLE,
  },

  // Bottom panel
  panelWrap: {
    position: "absolute",
    left: 0,
    right: 0,
  },
  panelFill: {
    flex: 1,
  },
  panelInner: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
  },
  handle: {
    ...handleDot,
    marginBottom: 14,
  },
  flexSpacer: {
    flex: 1,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 12,
  },
  rowButton: {
    flex: 1,
  },
  rowButtonWide: {
    flex: 1.35,
  },
  fullWidthBtn: {
    width: "100%",
    marginTop: 16,
  },
  secondaryPill: {
    height: 52,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    ...elevatedButtonStyle("secondary"),
  },
  secondaryPillText: {
    fontSize: 15,
    fontWeight: "600",
    color: BUTTON_INK_DARK,
  },
  secondaryPillDisabled: {
    opacity: 0.55,
  },
  secondaryPillIcon: {
    marginRight: 6,
  },

  // List panel
  panelHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  panelHeaderText: {
    flex: 1,
  },
  panelTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.3,
  },
  panelSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  placeList: {
    flex: 1,
    marginBottom: 12,
  },
  listSearchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 44,
    borderRadius: 14,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.12)",
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  listSearchInput: {
    flex: 1,
    fontSize: 14.5,
    color: GLASS_INK,
    paddingVertical: 0,
  },
  searchEmptyWrap: {
    alignItems: "center",
    paddingVertical: 28,
    gap: 6,
  },
  searchEmptyTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  searchEmptyClear: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  placeSkeletonList: {
    gap: 10,
  },
  placeSkeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.72)",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  placeSkeletonText: {
    flex: 1,
    marginLeft: 12,
  },
  skeletonGap: {
    marginTop: 5,
  },
  skeletonGapSmall: {
    marginTop: 4,
  },
  listGap: {
    height: 10,
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.72)",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  placeRowText: {
    flex: 1,
  },
  placeRowName: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
  },
  placeRowMeta: {
    fontSize: 13,
    color: GLASS_PURPLE,
    fontWeight: "600",
    marginTop: 1,
  },
  placeRowFor: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
    marginTop: 2,
  },
  placeRowAdded: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  iconDisc: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  iconDiscLarge: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  centerFill: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 12,
  },
  centerFillText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  emptyIconDisc: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: GLASS_INK,
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },

  // Detail panel
  allPlacesRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingVertical: 4,
    marginBottom: 8,
    gap: 4,
  },
  allPlacesText: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  detailHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
  },
  detailName: {
    fontSize: 20,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.3,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.68)",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
  },
  infoIcon: {
    marginRight: 10,
  },
  infoTextWrap: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    marginTop: 1,
  },
  viewOnlyText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    paddingHorizontal: 8,
  },

  // Wizard
  progressRow: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 8,
  },
  progressBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  progressBarActive: {
    backgroundColor: GLASS_PURPLE,
  },
  progressBarIdle: {
    backgroundColor: "rgba(124, 58, 237, 0.18)",
  },
  wizardTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.3,
  },
  wizardSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    marginTop: 4,
    marginBottom: 14,
  },
  wizardTip: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 16,
  },
  nameChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexBasis: "48%",
    flexGrow: 1,
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.74)",
  },
  nameChipSelected: {
    backgroundColor: GLASS_PURPLE,
  },
  chipIcon: {
    marginRight: 6,
  },
  nameChipText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  nameChipTextSelected: {
    color: "#FFFFFF",
  },
  fieldError: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
    color: GLASS_RED,
    marginTop: 8,
  },
  stepScroll: {
    flex: 1,
    marginBottom: 12,
  },
  stepAnimWrap: {
    flex: 1,
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.72)",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  memberRowSelected: {
    backgroundColor: "#FFFFFF",
    borderColor: "rgba(124, 58, 237, 0.24)",
  },
  memberCheck: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: "rgba(36, 0, 71, 0.24)",
    backgroundColor: "rgba(255, 255, 255, 0.8)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  memberCheckSelected: {
    backgroundColor: GLASS_PURPLE,
    borderColor: GLASS_PURPLE,
  },
  memberAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  memberAvatarInitial: {
    fontSize: 15,
    fontWeight: "800",
    color: GLASS_PURPLE,
  },
  memberRowText: {
    flex: 1,
  },
  memberRowName: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  memberRowMeta: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  assignmentHint: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginBottom: 10,
    minHeight: 17,
  },
  assignmentHintError: {
    color: GLASS_RED,
  },

  radiusCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: "rgba(26, 26, 30, 0.10)",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  radiusSummaryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 10,
  },
  radiusSummaryText: {
    flex: 1,
  },
  radiusTierTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
  },
  radiusTierSubtitle: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  radiusValue: {
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: -0.4,
    color: GLASS_PURPLE,
    fontVariant: ["tabular-nums"],
  },

  // Errors
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  errorIcon: {
    marginRight: 8,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_RED,
    fontWeight: "600",
  },
});
