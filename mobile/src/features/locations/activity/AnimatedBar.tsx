import React from "react";
import { StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type AnimatedBarProps = {
  /** Share of the full size, from 0 to 1. */
  fraction: number;
  /** Size in px that fraction 1 maps to (bar height for vertical charts, track width for horizontal ones). */
  basisPx: number;
  orientation?: "vertical" | "horizontal";
  /** Smallest visible size when fraction is above 0. */
  minPx?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

/**
 * One chart bar whose size eases between values on the UI thread. New mounts
 * grow from 0, value changes retarget from the current size, so rapid filter
 * taps animate instead of snapping. Reduce motion sets the size directly.
 */
export function AnimatedBar({
  fraction,
  basisPx,
  orientation = "vertical",
  minPx = 0,
  style,
  children,
}: AnimatedBarProps) {
  const reduceMotion = useMotionPreference();
  const clamped = Math.max(0, Math.min(1, fraction));
  const basis = Math.max(0, basisPx);
  const target =
    clamped > 0 ? Math.max(minPx, clamped * basis) : 0;
  const cappedTarget = Math.min(basis || target, target);

  const size = useSharedValue(0);

  React.useEffect(() => {
    if (reduceMotion) {
      size.value = cappedTarget;
      return;
    }
    size.value = withTiming(cappedTarget, {
      duration: MOTION.duration.layout,
      easing: MOTION.easing.move,
    });
  }, [cappedTarget, reduceMotion, size]);

  const animatedStyle = useAnimatedStyle(() =>
    orientation === "horizontal"
      ? { width: size.value }
      : { height: size.value },
  );

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}
