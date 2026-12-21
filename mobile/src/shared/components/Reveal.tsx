import React, { useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";

type RevealProps = {
  children: React.ReactNode;
  /** Snap to the final state instead of animating (system reduce motion). */
  reduceMotion?: boolean;
  /** Stagger delay in milliseconds. */
  delay?: number;
  duration?: number;
  offsetX?: number;
  offsetY?: number;
  initialScale?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Entrance reveal: fades and slides/scales its children in with an optional
 * stagger delay. Mount it conditionally (or change its key) to replay it.
 */
export function Reveal({
  children,
  reduceMotion = false,
  delay = 0,
  duration = 360,
  offsetX = 0,
  offsetY = 14,
  initialScale = 1,
  style,
}: RevealProps) {
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withDelay(
      delay,
      withTiming(1, { duration, easing: Easing.out(Easing.cubic) })
    );
    return () => cancelAnimation(progress);
  }, [delay, duration, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateX: (1 - progress.value) * offsetX },
      { translateY: (1 - progress.value) * offsetY },
      { scale: initialScale + (1 - initialScale) * progress.value },
    ],
  }));

  return (
    <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
  );
}
