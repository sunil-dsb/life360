/* eslint-disable react-hooks/immutability */
import React, { useCallback, useRef, useState, type ReactNode } from "react";
import {
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type AnimatedHeightViewProps = {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  duration?: number;
  animateOnMount?: boolean;
};

/**
 * Clips to a measured height and eases whenever the inner content changes
 * height. Keeps the natural content mounted so layout measurement stays
 * accurate (text wrapping, conditional blocks, validation messages, etc.).
 */
export function AnimatedHeightView({
  children,
  style,
  contentStyle,
  duration = MOTION.duration.layout,
  animateOnMount = false,
}: AnimatedHeightViewProps) {
  const reduceMotion = useMotionPreference();
  const height = useSharedValue(0);
  const [ready, setReady] = useState(false);
  const initializedRef = useRef(false);
  const lastHeightRef = useRef(0);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.max(0, Math.round(event.nativeEvent.layout.height));
      if (Math.abs(next - lastHeightRef.current) < 0.5) return;
      lastHeightRef.current = next;

      if (!initializedRef.current) {
        initializedRef.current = true;
        height.value = next;
        if (!animateOnMount) {
          setReady(true);
          return;
        }
      }

      if (reduceMotion || duration <= 0) {
        height.value = next;
      } else {
        height.value = withTiming(next, {
          duration,
          easing: MOTION.easing.move,
        });
      }
      setReady(true);
    },
    [animateOnMount, duration, height, reduceMotion]
  );

  const animatedStyle = useAnimatedStyle(() => {
    if (!ready) return {};
    return { height: height.value };
  });

  return (
    <Animated.View style={[style, { overflow: "hidden" }, animatedStyle]}>
      <View onLayout={handleLayout} style={contentStyle}>
        {children}
      </View>
    </Animated.View>
  );
}

export default AnimatedHeightView;
