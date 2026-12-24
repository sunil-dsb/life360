import React, { useCallback, useEffect, useMemo } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";
import { useMotionPreference } from "@/shared/motion/MotionProvider";

/** Geofence radius bounds, matching the server-side clamp (50–2000 m). */
export const RADIUS_MIN = 50;
export const RADIUS_MAX = 2000;
export const RADIUS_STEP = 10;
const ACCESSIBILITY_STEP = 50;

const THUMB_SIZE = 30;
const TOUCH_HEIGHT = 48;
const RAIL_HEIGHT = 8;

/** Clamp and snap any stored radius to a value the slider can represent. */
export function normalizeRadius(radiusMeters: number): number {
  if (!Number.isFinite(radiusMeters)) return RADIUS_MIN;
  const snapped = Math.round(radiusMeters / RADIUS_STEP) * RADIUS_STEP;
  return Math.max(RADIUS_MIN, Math.min(RADIUS_MAX, snapped));
}

type RadiusSliderProps = {
  value: number;
  onChange: (radiusMeters: number) => void;
  accessibilityLabel?: string;
};

/**
 * Horizontal radius slider (50–2000 m, 10 m snap) built on gesture-handler
 * and Reanimated so no extra native slider dependency is needed. Drag or tap
 * anywhere on the track; the thumb sits inside the touch area so both ends
 * of the range remain reachable at full width.
 */
export function RadiusSlider({
  value,
  onChange,
  accessibilityLabel = "Place size",
}: RadiusSliderProps) {
  const initialProgress = (normalizeRadius(value) - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN);
  const progress = useSharedValue(initialProgress);
  const trackWidth = useSharedValue(0);
  const thumbScale = useSharedValue(1);
  const lastSent = useSharedValue<number | null>(null);
  const reduceMotion = useMotionPreference();

  const current = normalizeRadius(value);

  // Keep the thumb in sync when the value changes from outside a drag
  // (opening the step, editing a place, accessibility actions). Ignore prop
  // echoes while a drag is in flight: on a busy JS thread the echoed value can
  // lag behind the UI-thread thumb and snap it backwards for a frame.
  useEffect(() => {
    if (lastSent.value !== null) return;
    progress.set((current - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN));
  }, [current, progress, lastSent]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      trackWidth.set(Math.max(0, event.nativeEvent.layout.width - THUMB_SIZE));
    },
    [trackWidth]
  );

  const gesture = useMemo(() => {
    const applyFromX = (x: number) => {
      "worklet";
      const width = trackWidth.value;
      if (width <= 0) return;
      const ratio = Math.max(
        0,
        Math.min(1, (x - THUMB_SIZE / 2) / width)
      );
      const rawRadius = RADIUS_MIN + ratio * (RADIUS_MAX - RADIUS_MIN);
      const snapped = Math.max(
        RADIUS_MIN,
        Math.min(RADIUS_MAX, Math.round(rawRadius / RADIUS_STEP) * RADIUS_STEP)
      );
      progress.set((snapped - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN));
      if (lastSent.value !== snapped) {
        lastSent.set(snapped);
        scheduleOnRN(onChange, snapped);
      }
    };

    const pan = Gesture.Pan()
      .activeOffsetX([-4, 4])
      .failOffsetY([-18, 18])
      .onStart(() => {
        // Scale only after the gesture wins, so a vertical scroll that starts
        // on the track never pulses the thumb on touch-down.
        thumbScale.set(
          reduceMotion
            ? 1.06
            : withSpring(1.06, { damping: 20, stiffness: 320 })
        );
      })
      .onUpdate((event) => {
        applyFromX(event.x);
      })
      .onFinalize(() => {
        lastSent.set(null);
        thumbScale.set(
          reduceMotion ? 1 : withSpring(1, { damping: 20, stiffness: 300 })
        );
      });

    const tap = Gesture.Tap()
      .maxDistance(12)
      .onStart((event) => {
        applyFromX(event.x);
      });

    return Gesture.Race(pan, tap);
  }, [lastSent, onChange, progress, reduceMotion, thumbScale, trackWidth]);

  const fillStyle = useAnimatedStyle(() => ({
    width: progress.value * trackWidth.value,
  }));

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.value * trackWidth.value },
      { scale: thumbScale.value },
    ],
  }));

  const handleAccessibilityAction = useCallback(
    (actionName: string) => {
      const next =
        actionName === "increment"
          ? Math.min(RADIUS_MAX, current + ACCESSIBILITY_STEP)
          : actionName === "decrement"
            ? Math.max(RADIUS_MIN, current - ACCESSIBILITY_STEP)
            : null;
      if (next != null && next !== current) onChange(next);
    },
    [current, onChange]
  );

  return (
    <View style={styles.root}>
      <GestureDetector gesture={gesture}>
        <View
          style={styles.touchArea}
          onLayout={handleLayout}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint="Swipe up or down to adjust how big the area is."
          accessibilityValue={{
            min: RADIUS_MIN,
            max: RADIUS_MAX,
            now: current,
            text: `${current} metres`,
          }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(event) =>
            handleAccessibilityAction(event.nativeEvent.actionName)
          }
        >
          <View style={styles.rail} pointerEvents="none" />
          <Animated.View style={[styles.fill, fillStyle]} pointerEvents="none" />
          <Animated.View style={[styles.thumb, thumbStyle]} pointerEvents="none" />
        </View>
      </GestureDetector>
      <View style={styles.rangeRow} pointerEvents="none">
        <Text style={styles.rangeText}>{RADIUS_MIN} m</Text>
        <Text style={styles.rangeText}>{RADIUS_MAX} m</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: "100%",
  },
  touchArea: {
    height: TOUCH_HEIGHT,
    justifyContent: "center",
  },
  rail: {
    position: "absolute",
    left: THUMB_SIZE / 2,
    right: THUMB_SIZE / 2,
    top: (TOUCH_HEIGHT - RAIL_HEIGHT) / 2,
    height: RAIL_HEIGHT,
    borderRadius: RAIL_HEIGHT / 2,
    backgroundColor: "rgba(124, 58, 237, 0.16)",
  },
  fill: {
    position: "absolute",
    left: THUMB_SIZE / 2,
    top: (TOUCH_HEIGHT - RAIL_HEIGHT) / 2,
    height: RAIL_HEIGHT,
    borderRadius: RAIL_HEIGHT / 2,
    backgroundColor: GLASS_PURPLE,
  },
  thumb: {
    position: "absolute",
    left: 0,
    top: (TOUCH_HEIGHT - THUMB_SIZE) / 2,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: "#FFFFFF",
    borderWidth: 3,
    borderColor: GLASS_PURPLE,
    shadowColor: "#3B1A78",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 5,
    elevation: 5,
  },
  rangeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 2,
    paddingHorizontal: 4,
  },
  rangeText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    fontVariant: ["tabular-nums"],
  },
});
