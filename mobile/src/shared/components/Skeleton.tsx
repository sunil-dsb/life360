import React, {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from "react";
import {
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useMotionPreference } from "@/shared/motion/MotionProvider";

const SkeletonPulseContext = createContext<SharedValue<number> | null>(null);

const PULSE_DURATION = 850;
const DEFAULT_SKELETON_COLOR = "rgba(18, 12, 46, 0.09)";

type SkeletonGroupProps = {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/**
 * Shares one UI-thread pulse across every skeleton inside so placeholder
 * blocks breathe together instead of shimmering out of phase. Sits inside
 * real screen chrome and matches the final layout's geometry.
 */
export function SkeletonGroup({ children, style }: SkeletonGroupProps) {
  const reduceMotion = useMotionPreference();
  const progress = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(progress);
      progress.value = 1;
      return undefined;
    }
    progress.value = withRepeat(
      withTiming(0, {
        duration: PULSE_DURATION,
        easing: Easing.inOut(Easing.quad),
      }),
      -1,
      true
    );
    return () => cancelAnimation(progress);
  }, [progress, reduceMotion]);

  return (
    <SkeletonPulseContext.Provider value={progress}>
      <View style={style}>{children}</View>
    </SkeletonPulseContext.Provider>
  );
}

type SkeletonProps = {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
};

/**
 * Static-geometry placeholder block. Uses an opacity-only pulse on the UI
 * thread (no gradients, no per-frame JS) and holds still under reduce motion.
 */
export function Skeleton({
  width = "100%",
  height = 12,
  radius = 6,
  color = DEFAULT_SKELETON_COLOR,
  style,
}: SkeletonProps) {
  const reduceMotion = useMotionPreference();
  const groupProgress = useContext(SkeletonPulseContext);
  const ownProgress = useSharedValue(1);

  useEffect(() => {
    if (groupProgress || reduceMotion) return undefined;
    ownProgress.value = withRepeat(
      withTiming(0, {
        duration: PULSE_DURATION,
        easing: Easing.inOut(Easing.quad),
      }),
      -1,
      true
    );
    return () => cancelAnimation(ownProgress);
  }, [groupProgress, ownProgress, reduceMotion]);

  const pulse = groupProgress ?? ownProgress;
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: reduceMotion
      ? 1
      : interpolate(pulse.value, [0, 1], [0.45, 1]),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: color,
        },
        style,
        animatedStyle,
      ]}
    />
  );
}

export default Skeleton;
