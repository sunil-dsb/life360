/* eslint-disable react-hooks/refs, react-hooks/immutability */
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type CollapsibleProps = {
  open: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  duration?: number;
};

/**
 * Smoothly expands/collapses inline content by animating measured height and
 * opacity. Keeps the last open children mounted during the exit so text does
 * not vanish before the collapse finishes.
 */
export function Collapsible({
  open,
  children,
  style,
  duration = MOTION.duration.layout,
}: CollapsibleProps) {
  const reduceMotion = useMotionPreference();
  const [contentHeight, setContentHeight] = useState(0);
  const [ready, setReady] = useState(false);
  const height = useSharedValue(0);
  const initializedRef = useRef(false);
  const initialOpenRef = useRef(open);
  const lastChildrenRef = useRef<ReactNode>(children);

  if (open) {
    lastChildrenRef.current = children;
  }

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.max(0, Math.round(event.nativeEvent.layout.height));
      setContentHeight((prev) => (prev === next ? prev : next));
      if (!initializedRef.current) {
        initializedRef.current = true;
        height.value = open ? next : 0;
        setReady(true);
      }
    },
    [height, open]
  );

  useEffect(() => {
    if (!initializedRef.current) return;
    const target = open ? contentHeight : 0;
    if (reduceMotion || duration <= 0) {
      height.value = target;
      return;
    }
    height.value = withTiming(target, {
      duration: open ? duration : Math.min(duration, MOTION.duration.exit),
      easing: open ? MOTION.easing.enter : MOTION.easing.exit,
    });
  }, [contentHeight, duration, height, open, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    // Before the first measurement, open content keeps its natural layout
    // (no one-frame hidden flash) while closed content stays fully collapsed.
    if (!ready) {
      return initialOpenRef.current ? {} : { height: 0, opacity: 0 };
    }
    const max = Math.max(contentHeight, 1);
    return {
      height: height.value,
      opacity: interpolate(
        height.value,
        [0, Math.min(max, Math.max(12, max * 0.5))],
        [0, 1],
        Extrapolation.CLAMP
      ),
    };
  });

  // Only measure off-flow when collapsed or after first measurement so an
  // initially open Collapsible renders at its natural height on frame 1.
  const measureAbsolute = ready || !initialOpenRef.current;

  return (
    <Animated.View
      pointerEvents={open ? "auto" : "none"}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      style={[style, { overflow: "hidden" }, animatedStyle]}
    >
      <View
        style={measureAbsolute ? { position: "absolute", top: 0, left: 0, right: 0 } : undefined}
        onLayout={handleLayout}
      >
        {open ? children : lastChildrenRef.current}
      </View>
    </Animated.View>
  );
}

export default Collapsible;
