import React, { useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

type FloatingPinProps = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
  distance?: number;
  reduceMotion?: boolean;
};

/** Gentle idle bob for the decorative onboarding badges. */
export function FloatingPin({
  children,
  style,
  delay = 0,
  distance = 4,
  reduceMotion = false,
}: FloatingPinProps) {
  const progress = useSharedValue(reduceMotion ? 0.5 : 0);

  useEffect(() => {
    if (reduceMotion) {
      progress.value = 0.5;
      return;
    }
    progress.value = 0;
    progress.value = withDelay(
      delay,
      withRepeat(
        withTiming(1, { duration: 2100, easing: Easing.inOut(Easing.ease) }),
        -1,
        true
      )
    );
    return () => cancelAnimation(progress);
  }, [delay, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (progress.value - 0.5) * distance * 2 }],
  }));

  return (
    <Animated.View style={[style, animatedStyle]} pointerEvents="none">
      {children}
    </Animated.View>
  );
}
