import React, { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, Text, View, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Marker,
  type MapRef,
} from "@maplibre/maplibre-react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { GLASS_INK_ON_PURPLE, GLASS_PURPLE } from "@/shared/theme/glass";
import { statusLabel } from "@/features/locations/utils/geo";
import { MAP_LAYER_SETTLE_OFFSET } from "@/features/locations/utils/mapLayerMotion";
import { useMotionPreference } from "@/shared/motion/MotionProvider";

type MemberPinProps = ViewProps & {
  userId: string;
  lat: number;
  lng: number;
  initials: string;
  displayName: string;
  avatarUrl?: string | null;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  status?: "at_place" | "moving" | "idle" | "offline";
  sharingPaused?: boolean;
  isSelected?: boolean;
  /** Highlight priority members (e.g. active SOS alerts) visually above normal pins and clusters. */
  isUrgent?: boolean;
  /** Render as a compact tail-free pill anchored at the bottom of the name pill for threaded pins. */
  isThreaded?: boolean;
  /** Render the compact name pill under the tail tip (defaults to true). */
  showLabel?: boolean;
  /** Subtle fade applied to unrelated members while inspecting a notification event. */
  dimmed?: boolean;
  /**
   * Screen-space displacement (dp) from the member's true coordinate,
   * applied when colliding pins fan apart. Passed straight to the native
   * Marker offset: both platforms treat the JS offset in dp (Android's
   * MLRNMarkerView multiplies by display density internally), matching
   * MapRef.project() units.
   */
  offsetDp?: { x: number; y: number };
  /** Map handle used to glide short coordinate updates smoothly into place. */
  mapRef?: React.RefObject<MapRef | null>;
  /** 0..1 layer visibility; lets filtered people pins fade instead of unmounting. */
  visibility?: SharedValue<number>;
  /** False while the layer is hidden or exiting so pins cannot capture touches. */
  interactive?: boolean;
  onPress?: () => void;
};

export const PIN_PURPLE = "#240047";
export const PIN_LABEL_INK = "#1B112B";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pin geometry in dp. Exported so the callout and cluster pin attach to the
 * exact same squircle silhouette without duplicating magic numbers.
 */
export const PIN_OUTER = 68;
export const PIN_RING = 3;
export const PIN_INNER = PIN_OUTER - PIN_RING * 2;
/**
 * The reference pin is a squircle, not a circle: its corner radius is ~40% of
 * the width (measured 74px on a 190px face, 82px on the 208px ring), which
 * leaves a flat top/bottom edge and fuller shoulders.
 */
const PIN_CORNER_RATIO = 0.4;
export const PIN_RING_RADIUS = PIN_OUTER * PIN_CORNER_RATIO;
export const PIN_DISC_RADIUS = PIN_RING_RADIUS - PIN_RING;
/** Tail triangle height; its base sits at the bottom of the purple disc. */
export const PIN_TAIL_HEIGHT = 10;
/** Bottom of the purple face, where the tail's wide base starts. */
export const PIN_DISC_BOTTOM = PIN_OUTER - PIN_RING;
export const PIN_HEIGHT = PIN_DISC_BOTTOM + PIN_TAIL_HEIGHT;
export const PIN_WIDTH = PIN_OUTER;
/** Distance from the pin tip (the anchor point) up to the disc centre. */
export const PIN_DISC_CENTER_Y = PIN_HEIGHT - PIN_OUTER / 2;

/** Outer Marker width and compact name pill dimensions below the tail tip. */
export const PIN_MARKER_WIDTH = 104;
export const PIN_NAME_PILL_MAX_WIDTH = 96;
export const PIN_LABEL_GAP = 3;
export const PIN_LABEL_HEIGHT = 20;
export const PIN_LABEL_BOTTOM_PAD = 4;
/** Extra Marker height below the tail tip; offsetY compensates to keep tip pinned on (lng, lat). */
export const PIN_LABEL_OFFSET =
  PIN_LABEL_GAP + PIN_LABEL_HEIGHT + PIN_LABEL_BOTTOM_PAD;
export const PIN_TOTAL_HEIGHT = PIN_HEIGHT + PIN_LABEL_OFFSET;
/** Threaded pill dimensions: tail hidden, name pill tucked along the squircle bottom edge. */
export const PIN_THREADED_PILL_TUCK = 6;
export const PIN_THREADED_BOTTOM_PAD = PIN_LABEL_BOTTOM_PAD;
export const PIN_THREADED_HEIGHT =
  PIN_OUTER - PIN_THREADED_PILL_TUCK + PIN_LABEL_HEIGHT + PIN_THREADED_BOTTOM_PAD;
export const PIN_THREADED_UNLABELED_HEIGHT = PIN_OUTER + PIN_THREADED_BOTTOM_PAD;
export const PIN_THREADED_DISC_CENTER_Y =
  PIN_OUTER - PIN_THREADED_PILL_TUCK + PIN_LABEL_HEIGHT - PIN_OUTER / 2;
/** Effective width used when fanning nearby pins so adjacent name pills stay legible. */
export const PIN_FAN_WIDTH = 84;

export function formatPinName(displayName?: string | null): string | null {
  const trimmed = displayName?.trim();
  if (!trimmed || UUID_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Shared avatar-or-initial face for map pins: keeps the deep purple initial
 * visible while loading and swaps cleanly to the decoded photo on load.
 */
export function PinAvatarFace({
  uri,
  initial,
  size,
  borderRadius,
  fontSize = 24,
}: {
  uri?: string | null;
  initial: string;
  size: number;
  borderRadius: number;
  fontSize?: number;
}) {
  const normalizedUri = uri?.trim() || null;
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);

  const showImage = Boolean(normalizedUri && failedUri !== normalizedUri);
  const isImageLoaded = Boolean(showImage && loadedUri === normalizedUri);

  return (
    <View
      style={[
        styles.faceBase,
        { width: size, height: size, borderRadius },
      ]}
    >
      {!isImageLoaded && (
        <Text
          style={[
            styles.initials,
            { fontSize, lineHeight: Math.round(fontSize * 1.12) },
          ]}
          allowFontScaling={false}
        >
          {initial}
        </Text>
      )}
      {showImage && normalizedUri && (
        <Image
          source={{ uri: normalizedUri }}
          style={[
            styles.faceImage,
            { width: size, height: size, borderRadius },
          ]}
          resizeMode="cover"
          fadeDuration={0}
          onLoad={() => setLoadedUri(normalizedUri)}
          onError={() => setFailedUri(normalizedUri)}
          accessibilityIgnoresInvertColors
        />
      )}
    </View>
  );
}

/**
 * SafeCordon member pin: thick white squircle + tapered tail framing the
 * member's profile photo (or deep purple initial fallback while loading / absent)
 * and a compact name pill anchored cleanly below the tip.
 */
export function MemberPin({
  userId,
  lat,
  lng,
  initials,
  displayName,
  avatarUrl,
  status,
  sharingPaused = false,
  isSelected = false,
  isUrgent = false,
  isThreaded = false,
  showLabel = true,
  dimmed = false,
  offsetDp,
  mapRef,
  visibility,
  interactive = true,
  onPress,
}: MemberPinProps) {
  const reduceMotion = useMotionPreference();
  const moveX = useSharedValue(0);
  const moveY = useSharedValue(0);
  const previousCoordRef = useRef({ lng, lat });

  useEffect(() => {
    const previous = previousCoordRef.current;
    if (previous.lng === lng && previous.lat === lat) return;
    previousCoordRef.current = { lng, lat };

    const reset = () => {
      cancelAnimation(moveX);
      cancelAnimation(moveY);
      moveX.value = 0;
      moveY.value = 0;
    };

    const map = mapRef?.current ?? null;
    if (reduceMotion || !map) {
      reset();
      return undefined;
    }

    let cancelled = false;
    Promise.all([
      map.project([previous.lng, previous.lat]),
      map.project([lng, lat]),
    ])
      .then(([fromPx, toPx]) => {
        if (cancelled) return;
        const dx = fromPx[0] - toPx[0];
        const dy = fromPx[1] - toPx[1];
        const distance = Math.hypot(dx, dy);
        // Ignore sub-pixel jitter and large teleports (app resumed after a
        // long gap): gliding across a whole city looks worse than a cut.
        if (distance < 0.75 || distance > 520) {
          reset();
          return;
        }
        cancelAnimation(moveX);
        cancelAnimation(moveY);
        moveX.value = dx;
        moveY.value = dy;
        moveX.value = withTiming(0, {
          duration: 560,
          easing: Easing.out(Easing.cubic),
        });
        moveY.value = withTiming(0, {
          duration: 560,
          easing: Easing.out(Easing.cubic),
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [lng, lat, mapRef, moveX, moveY, reduceMotion]);

  const markerAnimStyle = useAnimatedStyle(() => {
    const progress = visibility ? visibility.value : 1;
    return {
      opacity: progress * (dimmed ? 0.42 : 1),
      transform: [
        { translateX: moveX.value },
        {
          translateY:
            moveY.value + (1 - progress) * MAP_LAYER_SETTLE_OFFSET,
        },
      ],
    };
  });

  const label = showLabel && !dimmed ? formatPinName(displayName) : null;
  const hasLabel = label !== null;
  const statusText = sharingPaused
    ? "Sharing paused"
    : status
      ? statusLabel(status)
      : null;

  // Always pass an explicit offset (even [0, 0]) so a pin returning to
  // its true spot reliably clears a previous fan offset on the native side.
  // - Standard pin: shift down by PIN_LABEL_OFFSET so anchor="bottom" pins the tail tip.
  // - Threaded pin: shift down by PIN_THREADED_BOTTOM_PAD so anchor="bottom" sits at
  //   the exact bottom-center of the name pill where the Bezier thread attaches.
  const nativeOffset: [number, number] = [
    offsetDp?.x ?? 0,
    (offsetDp?.y ?? 0) +
      (isThreaded ? PIN_THREADED_BOTTOM_PAD : hasLabel ? PIN_LABEL_OFFSET : 0),
  ];

  const markerStyle = isThreaded
    ? hasLabel
      ? styles.markerThreadedWithLabel
      : styles.markerThreaded
    : hasLabel
      ? styles.markerWithLabel
      : styles.marker;

  return (
    <Marker
      id={userId}
      lngLat={[lng, lat]}
      anchor="bottom"
      offset={nativeOffset}
      style={{ zIndex: isSelected ? 30 : isUrgent ? 20 : dimmed ? 1 : 2 }}
      pointerEvents={interactive ? "auto" : "none"}
      onPress={
        interactive
          ? (event) => {
              event.stopPropagation?.();
              onPress?.();
            }
          : undefined
      }
    >
      <Animated.View
        style={[markerStyle, markerAnimStyle]}
        pointerEvents={interactive ? "auto" : "none"}
        accessible={interactive}
        accessibilityRole={interactive ? "button" : undefined}
        accessibilityLabel={
          interactive
            ? `${label ?? displayName ?? userId}${statusText ? `, ${statusText}` : ""}`
            : undefined
        }
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
      >
        <View style={isThreaded ? styles.pinBodyThreaded : styles.pinBody}>
          <View style={[styles.ring, isSelected && styles.ringSelected]}>
            <PinAvatarFace
              uri={avatarUrl}
              initial={initials}
              size={PIN_INNER}
              borderRadius={PIN_DISC_RADIUS}
            />
          </View>
          {/* Tail after the ring so it paints on top of it (hidden in threaded mode). */}
          {!isThreaded && <View style={styles.tail} />}
          {sharingPaused && (
            <View style={styles.pausedBadge} pointerEvents="none">
              <Ionicons name="pause" size={10} color="#FFFFFF" />
            </View>
          )}
        </View>
        {hasLabel && (
          <View style={[styles.namePill, isThreaded && styles.namePillThreaded]}>
            <Text
              style={styles.nameText}
              numberOfLines={1}
              ellipsizeMode="tail"
              allowFontScaling={false}
            >
              {label}
            </Text>
          </View>
        )}
      </Animated.View>
    </Marker>
  );
}

export const PIN_DROP_SHADOW = [
  {
    dropShadow: {
      offsetX: 0,
      offsetY: 3,
      standardDeviation: 4,
      color: "rgba(0,0,0,0.28)",
    },
  },
];

const styles = StyleSheet.create({
  marker: {
    width: PIN_WIDTH,
    height: PIN_HEIGHT,
    alignItems: "center",
    filter: PIN_DROP_SHADOW,
  },
  markerWithLabel: {
    width: PIN_MARKER_WIDTH,
    height: PIN_TOTAL_HEIGHT,
    alignItems: "center",
    // Keep shadow inside Android's hardware layer bounds on the outer container.
    filter: PIN_DROP_SHADOW,
  },
  markerThreaded: {
    width: PIN_WIDTH,
    height: PIN_THREADED_UNLABELED_HEIGHT,
    alignItems: "center",
    filter: PIN_DROP_SHADOW,
  },
  markerThreadedWithLabel: {
    width: PIN_MARKER_WIDTH,
    height: PIN_THREADED_HEIGHT,
    alignItems: "center",
    filter: PIN_DROP_SHADOW,
  },
  pinBody: {
    width: PIN_WIDTH,
    height: PIN_HEIGHT,
    alignItems: "center",
  },
  pinBodyThreaded: {
    width: PIN_WIDTH,
    height: PIN_OUTER,
    alignItems: "center",
  },
  pausedBadge: {
    position: "absolute",
    top: 44,
    right: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    backgroundColor: "#7C3AED",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
  },
  tail: {
    position: "absolute",
    bottom: 0,
    left: (PIN_OUTER - 24) / 2,
    width: 0,
    height: 0,
    borderLeftWidth: 12,
    borderRightWidth: 12,
    borderTopWidth: PIN_TAIL_HEIGHT,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#FFFFFF",
  },
  ring: {
    width: PIN_OUTER,
    height: PIN_OUTER,
    borderRadius: PIN_RING_RADIUS,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  ringSelected: {
    borderWidth: 2,
    borderColor: GLASS_PURPLE,
  },
  faceBase: {
    backgroundColor: PIN_PURPLE,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  faceImage: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  initials: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 24,
    fontWeight: "800",
    lineHeight: 27,
    textAlign: "center",
    includeFontPadding: false,
  },
  namePill: {
    marginTop: PIN_LABEL_GAP,
    height: PIN_LABEL_HEIGHT,
    maxWidth: PIN_NAME_PILL_MAX_WIDTH,
    paddingHorizontal: 7,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.96)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36,0,71,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  namePillThreaded: {
    marginTop: -PIN_THREADED_PILL_TUCK,
  },
  nameText: {
    color: PIN_LABEL_INK,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 13,
    textAlign: "center",
    includeFontPadding: false,
  },
});

MemberPin.displayName = "MemberPin";
