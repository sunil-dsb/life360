import React, { useCallback, useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Svg, { Line } from "react-native-svg";

import { GLASS_PURPLE } from "@/shared/theme/glass";
import {
  PIN_DROP_SHADOW,
  PIN_LABEL_HEIGHT,
  PIN_LABEL_INK,
  PIN_NAME_PILL_MAX_WIDTH,
  PinAvatarFace,
  formatPinName,
} from "./MemberPin";

export type FanOverlayItem = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  dx: number;
  dy: number;
};

type PinFanOverlayProps = {
  /** Shared spot screen point (dp) from mapRef.project(centerLngLat). */
  spotPoint: { x: number; y: number };
  ringRadius: number;
  items: FanOverlayItem[];
  closing: boolean;
  reduceMotion: boolean;
  selectedUserId?: string | null;
  onSelectMember: (userId: string) => void;
  onDismiss: () => void;
  onCloseAnimationEnd: () => void;
};

const FAN_AVATAR_OUTER = 58;
const FAN_AVATAR_RING = 3;
const FAN_AVATAR_INNER = FAN_AVATAR_OUTER - FAN_AVATAR_RING * 2;
const FAN_AVATAR_RING_RADIUS = FAN_AVATAR_OUTER * 0.4;
const FAN_AVATAR_INNER_RADIUS = FAN_AVATAR_RING_RADIUS - FAN_AVATAR_RING;
const FAN_PILL_TUCK = 5;
const TOP_SHADOW_PAD = 6;
const FAN_CARD_WIDTH = PIN_NAME_PILL_MAX_WIDTH + 8;
const FAN_CARD_HEIGHT = TOP_SHADOW_PAD + FAN_AVATAR_OUTER - FAN_PILL_TUCK + PIN_LABEL_HEIGHT;
const FAN_AVATAR_CENTER_Y = FAN_AVATAR_OUTER / 2;
const DOT_HALO_SIZE = 18;
const DOT_CORE_SIZE = 10;

const FIRST_FACE_DELAY_MS = 60;
const STAGGER_MS = 35;
const CLOSE_DURATION_MS = 190;

function FanItemCard({
  item,
  index,
  spotPoint,
  closing,
  reduceMotion,
  isSelected,
  onSelect,
}: {
  item: FanOverlayItem;
  index: number;
  spotPoint: { x: number; y: number };
  closing: boolean;
  reduceMotion: boolean;
  isSelected: boolean;
  onSelect: (userId: string) => void;
}) {
  const travel = useSharedValue(reduceMotion ? 1 : 0);
  const scale = useSharedValue(reduceMotion ? 1 : 0.3);
  const opacity = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (closing) {
      cancelAnimation(travel);
      cancelAnimation(scale);
      cancelAnimation(opacity);
      if (reduceMotion) return;
      const easeIn = Easing.in(Easing.cubic);
      travel.value = withTiming(0, { duration: CLOSE_DURATION_MS, easing: easeIn });
      scale.value = withTiming(0.3, { duration: CLOSE_DURATION_MS, easing: easeIn });
      opacity.value = withTiming(0, {
        duration: 155,
        easing: Easing.in(Easing.quad),
      });
      return;
    }

    if (reduceMotion) {
      travel.value = 1;
      scale.value = 1;
      opacity.value = 1;
      return;
    }

    const delay = FIRST_FACE_DELAY_MS + index * STAGGER_MS;
    travel.value = withDelay(
      delay,
      withSpring(1, { damping: 14, stiffness: 215, mass: 0.85 }),
    );
    scale.value = withDelay(
      delay,
      withSpring(1, { damping: 13, stiffness: 235, mass: 0.8 }),
    );
    opacity.value = withDelay(
      delay,
      withTiming(1, { duration: 115, easing: Easing.out(Easing.quad) }),
    );
  }, [closing, index, opacity, reduceMotion, scale, travel]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: item.dx * travel.value },
      { translateY: item.dy * travel.value },
      { scale: scale.value },
    ],
  }));

  const label = formatPinName(item.displayName) ?? item.displayName ?? "Member";
  const initial = (label.trim() || "?").charAt(0).toUpperCase();

  return (
    <Animated.View
      style={[
        styles.cardAnchor,
        {
          left: spotPoint.x - FAN_CARD_WIDTH / 2,
          top: spotPoint.y - FAN_AVATAR_CENTER_Y - TOP_SHADOW_PAD,
        },
        animStyle,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Select ${label}`}
        onPress={() => onSelect(item.userId)}
        style={styles.cardPressable}
      >
        <View style={[styles.avatarRing, isSelected && styles.avatarRingSelected]}>
          <PinAvatarFace
            uri={item.avatarUrl}
            initial={initial}
            size={FAN_AVATAR_INNER}
            borderRadius={FAN_AVATAR_INNER_RADIUS}
            fontSize={21}
          />
        </View>
        <View style={styles.namePill}>
          <Text
            style={styles.nameText}
            numberOfLines={1}
            ellipsizeMode="tail"
            allowFontScaling={false}
          >
            {label}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Animated Reanimated overlay rendering a co-located same-spot group as an
 * expandable ring around the shared spot dot. Placed above <Map> at
 * `map.project(centerLngLat)`.
 */
export function PinFanOverlay({
  spotPoint,
  ringRadius,
  items,
  closing,
  reduceMotion,
  selectedUserId,
  onSelectMember,
  onDismiss,
  onCloseAnimationEnd,
}: PinFanOverlayProps) {
  const ringScale = useSharedValue(reduceMotion ? 1 : 0.2);
  const ringOpacity = useSharedValue(reduceMotion ? 1 : 0);
  const closeFinishedRef = useRef(false);

  const notifyCloseDone = useCallback(() => {
    if (closeFinishedRef.current) return;
    closeFinishedRef.current = true;
    onCloseAnimationEnd();
  }, [onCloseAnimationEnd]);

  useEffect(() => {
    if (!closing) {
      closeFinishedRef.current = false;
      if (reduceMotion) {
        ringScale.value = 1;
        ringOpacity.value = 1;
        return;
      }
      ringScale.value = withTiming(1, {
        duration: 210,
        easing: Easing.out(Easing.cubic),
      });
      ringOpacity.value = withTiming(1, {
        duration: 165,
        easing: Easing.out(Easing.quad),
      });
      return;
    }

    if (reduceMotion) {
      const t = setTimeout(notifyCloseDone, 0);
      return () => clearTimeout(t);
    }

    cancelAnimation(ringScale);
    cancelAnimation(ringOpacity);

    ringOpacity.value = withTiming(0, {
      duration: CLOSE_DURATION_MS,
      easing: Easing.in(Easing.cubic),
    });
    ringScale.value = withTiming(
      0.2,
      { duration: CLOSE_DURATION_MS, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) {
          scheduleOnRN(notifyCloseDone);
        }
      },
    );

    const fallback = setTimeout(notifyCloseDone, CLOSE_DURATION_MS + 45);
    return () => clearTimeout(fallback);
  }, [closing, notifyCloseDone, reduceMotion, ringOpacity, ringScale]);

  const ringAnimStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));

  const ringDiameter = ringRadius * 2;

  return (
    <View style={styles.overlay} pointerEvents={closing ? "none" : "box-none"}>
      {/* Translucent ring track + radial spoke threads scaling 0.2 -> 1.
          Keep pointerEvents="none" so pinch-zoom and pan work anywhere on the
          map, while taps inside/outside the ring fall through to <Map onPress>. */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ringWrap,
          {
            left: spotPoint.x - ringRadius,
            top: spotPoint.y - ringRadius,
            width: ringDiameter,
            height: ringDiameter,
          },
          ringAnimStyle,
        ]}
      >
        <Svg
          width={ringDiameter}
          height={ringDiameter}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          {items.map((item) => (
            <Line
              key={item.userId}
              x1={ringRadius}
              y1={ringRadius}
              x2={ringRadius + item.dx}
              y2={ringRadius + item.dy}
              stroke="rgba(124, 58, 237, 0.30)"
              strokeWidth={1.75}
              strokeLinecap="round"
            />
          ))}
        </Svg>
        <View
          pointerEvents="none"
          style={[
            styles.ringCircle,
            {
              width: ringDiameter,
              height: ringDiameter,
              borderRadius: ringRadius,
            },
          ]}
        />
      </Animated.View>

      {/* Center shared GPS dot (tapping closes the fan) */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Shared spot pinpoint"
        hitSlop={16}
        onPress={onDismiss}
        style={[
          styles.centerDotWrap,
          {
            left: spotPoint.x - DOT_HALO_SIZE / 2,
            top: spotPoint.y - DOT_HALO_SIZE / 2,
          },
        ]}
      >
        <View style={styles.centerDotHalo}>
          <View style={styles.centerDotCore} />
        </View>
      </Pressable>

      {/* Fanned member avatar cards traveling out along the ring */}
      {items.map((item, idx) => (
        <FanItemCard
          key={item.userId}
          item={item}
          index={idx}
          spotPoint={spotPoint}
          closing={closing}
          reduceMotion={reduceMotion}
          isSelected={selectedUserId === item.userId}
          onSelect={onSelectMember}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 8,
  },
  ringWrap: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  ringCircle: {
    backgroundColor: "rgba(124, 58, 237, 0.08)",
    borderWidth: 1.5,
    borderColor: "rgba(124, 58, 237, 0.32)",
  },
  centerDotWrap: {
    position: "absolute",
    width: DOT_HALO_SIZE,
    height: DOT_HALO_SIZE,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  centerDotHalo: {
    width: DOT_HALO_SIZE,
    height: DOT_HALO_SIZE,
    borderRadius: DOT_HALO_SIZE / 2,
    backgroundColor: "rgba(124, 58, 237, 0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  centerDotCore: {
    width: DOT_CORE_SIZE,
    height: DOT_CORE_SIZE,
    borderRadius: DOT_CORE_SIZE / 2,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  cardAnchor: {
    position: "absolute",
    width: FAN_CARD_WIDTH,
    height: FAN_CARD_HEIGHT,
    alignItems: "center",
    zIndex: 3,
  },
  cardPressable: {
    paddingTop: TOP_SHADOW_PAD,
    alignItems: "center",
    filter: PIN_DROP_SHADOW,
  },
  avatarRing: {
    width: FAN_AVATAR_OUTER,
    height: FAN_AVATAR_OUTER,
    borderRadius: FAN_AVATAR_RING_RADIUS,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRingSelected: {
    borderWidth: 2,
    borderColor: GLASS_PURPLE,
  },
  namePill: {
    marginTop: -FAN_PILL_TUCK,
    height: PIN_LABEL_HEIGHT,
    maxWidth: PIN_NAME_PILL_MAX_WIDTH,
    paddingHorizontal: 7,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.97)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36,0,71,0.16)",
    alignItems: "center",
    justifyContent: "center",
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

PinFanOverlay.displayName = "PinFanOverlay";
