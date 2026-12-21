import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { GLASS_PURPLE } from "@/shared/theme/glass";

type OnboardingProgressProps = {
  /** 1 = account steps (login/name), 2 = circle step (create/join). */
  activeIndex: 1 | 2;
  reduceMotion?: boolean;
};

/**
 * Two-segment onboarding progress indicator. The active segments fill from the
 * left with a short timing animation when the step advances or returns.
 */
export function OnboardingProgress({
  activeIndex,
  reduceMotion = false,
}: OnboardingProgressProps) {
  const first = useSharedValue(reduceMotion ? 1 : 0);
  const second = useSharedValue(
    reduceMotion ? (activeIndex === 2 ? 1 : 0) : 0
  );

  useEffect(() => {
    if (reduceMotion) {
      first.value = 1;
      second.value = activeIndex === 2 ? 1 : 0;
      return;
    }
    first.value = withTiming(1, {
      duration: 420,
      easing: Easing.out(Easing.cubic),
    });
    second.value = withTiming(activeIndex === 2 ? 1 : 0, {
      duration: 320,
      easing: Easing.out(Easing.cubic),
    });
    return () => {
      cancelAnimation(first);
      cancelAnimation(second);
    };
  }, [activeIndex, first, reduceMotion, second]);

  const firstStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: first.value }],
  }));
  const secondStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: second.value }],
  }));

  return (
    <View style={styles.row}>
      <View style={styles.track}>
        <Animated.View style={[styles.fill, firstStyle]} />
      </View>
      <View style={styles.track}>
        <Animated.View style={[styles.fill, secondStyle]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 6,
    width: "100%",
  },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: "rgba(124, 58, 237, 0.20)",
  },
  fill: {
    width: "100%",
    height: "100%",
    borderRadius: 2,
    backgroundColor: GLASS_PURPLE,
    transformOrigin: "left",
  },
});
