import {
  Image,
  LayoutChangeEvent,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewProps,
} from "react-native";
import { MapRef, type PixelPoint } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useState } from "react";

import houseIcon from "../../../../assets/place-home.png";
import { buildCallout } from "@/features/locations/utils/callout";
import type { MemberPresence, MemberLocation } from "@/features/locations/types";
import { Presence } from "@/shared/components/Presence";
import {
  PIN_DISC_CENTER_Y,
  PIN_HEIGHT,
  PIN_OUTER,
  PIN_THREADED_DISC_CENTER_Y,
  PIN_WIDTH,
} from "./MemberPin";

/** Muted purple-grey label, near-black value , sampled from the reference. */
const CALLOUT_LABEL = "#7B7287";
const CALLOUT_VALUE = "#0A090D";
const CALLOUT_BG = "#FFFFFF";

/** How far the pill's corner tucks into the pin, as a fraction of its width. */
const PIN_OVERLAP_X = PIN_OUTER * 0.232;
/** Pill's bottom edge sits this far above the disc centre. */
const PIN_OVERLAP_Y = PIN_OUTER * 0.234;
/** Space between the pill and the screen edge. */
const SCREEN_MARGIN = 8;

/**
 * Compact SafeCordon callout pill: place icon + "Here for" dwell (or a
 * status fallback), attached to the upper-right of a member pin. Positioned
 * above the map via mapRef.project() and re-projected as the camera moves.
 *
 * Renders immediately from member state, then enriches when presence arrives
 * , the pin is never a blank bubble.
 */
export function MemberCallout({
  mapRef,
  lng,
  lat,
  cameraKey,
  presence,
  member,
  pinOffsetDp,
  isThreaded = false,
  hidden = false,
  onPress,
}: ViewProps & {
  mapRef: React.RefObject<MapRef | null> | null;
  lng: number;
  lat: number;
  cameraKey: number;
  presence: MemberPresence | null;
  member: MemberLocation | null;
  /**
   * Displacement (dp) of the displayed pin from (lng, lat) when pins fan
   * apart, so the pill tucks into the fanned pin instead of the true
   * (overlapped) position. project() returns dp, so this adds directly.
   */
  pinOffsetDp?: { x: number; y: number };
  isThreaded?: boolean;
  /** True while the map camera is moving: the pill fades out instead of chasing it. */
  hidden?: boolean;
  onPress?: () => void;
}) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const pinOffsetX = pinOffsetDp?.x ?? 0;
  const pinOffsetY = pinOffsetDp?.y ?? 0;
  const projectionKey = `${lng}|${lat}|${pinOffsetX}|${pinOffsetY}|${cameraKey}`;
  const [pixel, setPixel] = useState<{
    x: number;
    y: number;
    key: string;
  } | null>(null);
  const [pillSize, setPillSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  // Re-project only after the camera settles (cameraKey changes once on
  // regionDidChange). The key stamp keeps the previous position on screen
  // during panning so the pill never trails the map frame-by-frame.
  useEffect(() => {
    const current = mapRef?.current ?? null;
    if (!current) return undefined;
    let cancelled = false;
    current
      .project([lng, lat])
      .then((p: PixelPoint) => {
        if (cancelled) return;
        setPixel({
          x: p[0] + pinOffsetX,
          y: p[1] + pinOffsetY,
          key: projectionKey,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapRef, lng, lat, pinOffsetX, pinOffsetY, projectionKey]);

  const handlePillLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setPillSize((prev) =>
      prev && prev.width === width && prev.height === height
        ? prev
        : { width, height }
    );
  }, []);

  const content = member && buildCallout(member, presence);

  const onScreen =
    pixel != null &&
    pixel.x > -PIN_WIDTH &&
    pixel.x < screenWidth + PIN_WIDTH &&
    pixel.y > -PIN_HEIGHT &&
    pixel.y < screenHeight + PIN_HEIGHT;
  const visible = !hidden && !!pixel && pixel.key === projectionKey && onScreen;

  if (!member || !content || !pixel) return null;

  const pillWidth = pillSize?.width ?? 0;
  const pillHeight = pillSize?.height ?? 0;

  const discCenterY =
    pixel.y - (isThreaded ? PIN_THREADED_DISC_CENTER_Y : PIN_DISC_CENTER_Y);

  // Reference placement: the pill's bottom-left corner tucks inside the
  // disc's upper-right, cutting the crescent notch. Mirror it near the edge.
  const fitsRight =
    pixel.x + PIN_OVERLAP_X + pillWidth <= screenWidth - SCREEN_MARGIN;
  const fitsLeft = pixel.x - PIN_OVERLAP_X - pillWidth >= SCREEN_MARGIN;

  let left: number;
  let top: number;
  if (fitsRight) {
    left = pixel.x + PIN_OVERLAP_X;
    top = discCenterY - PIN_OVERLAP_Y - pillHeight;
  } else if (fitsLeft) {
    left = pixel.x - PIN_OVERLAP_X - pillWidth;
    top = discCenterY - PIN_OVERLAP_Y - pillHeight;
  } else {
    left = pixel.x - pillWidth / 2;
    top = pixel.y - PIN_HEIGHT - SCREEN_MARGIN - pillHeight;
  }

  left = Math.max(
    SCREEN_MARGIN,
    Math.min(left, screenWidth - pillWidth - SCREEN_MARGIN)
  );
  top = Math.max(
    SCREEN_MARGIN,
    Math.min(top, screenHeight - pillHeight - SCREEN_MARGIN)
  );

  return (
    <Presence
      visible={visible}
      from="bottom"
      distance={6}
      duration={160}
      exitDuration={130}
      style={[styles.container, { left, top }]}
      pointerEvents={visible ? "box-none" : "none"}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={onPress}
        onLayout={handlePillLayout}
        style={[
          styles.pill,
          { maxWidth: screenWidth - SCREEN_MARGIN * 2 },
          pillSize == null && { opacity: 0 },
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${content.label}, ${content.value}`}
      >
        <PlaceIcon iconName={content.iconName} iconColor={content.iconBg} />
        <View style={styles.textBlock}>
          <Text style={styles.label} numberOfLines={1}>
            {content.label}
          </Text>
          <Text style={styles.value} numberOfLines={1}>
            {content.value}
          </Text>
        </View>
      </TouchableOpacity>
    </Presence>
  );
}

/** Illustrated home for "home"; single-colour Ionicons for every other kind. */
function PlaceIcon({
  iconName,
  iconColor,
}: {
  iconName: string;
  iconColor: string;
}) {
  if (iconName === "home") {
    return (
      <Image
        source={houseIcon}
        style={styles.houseImage}
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
    );
  }

  return (
    <View style={styles.iconSlot}>
      <Ionicons name={iconName as any} size={22} color={iconColor} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: CALLOUT_BG,
    borderRadius: 14,
    paddingVertical: 3,
    paddingHorizontal: 10,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 6,
  },
  textBlock: {
    flexShrink: 1,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 13,
    color: CALLOUT_LABEL,
    includeFontPadding: false,
    textAlignVertical: "center",
  },
  value: {
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 17,
    color: CALLOUT_VALUE,
    includeFontPadding: false,
    textAlignVertical: "center",
  },
  iconSlot: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  houseImage: {
    width: 26,
    height: 21,
  },
});

MemberCallout.displayName = "MemberCallout";
