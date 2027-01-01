/* eslint-disable react-hooks/refs, react-hooks/set-state-in-effect */
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

export type PresenceFrom = "bottom" | "top" | "scale" | "scaleTop" | "none";

type PresenceProps = {
  visible: boolean;
  children: ReactNode;
  /** Where the element enters from; exits back toward the same edge. */
  from?: PresenceFrom;
  distance?: number;
  duration?: number;
  exitDuration?: number;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "auto" | "none" | "box-none" | "box-only";
  onExited?: () => void;
};

/**
 * Mount-aware enter/exit wrapper. It keeps the last visible children mounted
 * until the exit animation finishes, retargets cleanly if reopened mid-exit,
 * and honours the system reduce-motion setting.
 */
export function Presence({
  visible,
  children,
  from = "bottom",
  distance = MOTION.distance.sm,
  duration = MOTION.duration.enter,
  exitDuration = MOTION.duration.exit,
  delay = 0,
  style,
  pointerEvents,
  onExited,
}: PresenceProps) {
  const reduceMotion = useMotionPreference();
  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(visible);
  const progress = useSharedValue(visible && !reduceMotion ? 0 : visible ? 1 : 0);
  const lastChildrenRef = useRef<ReactNode>(children);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  if (visible) {
    lastChildrenRef.current = children;
  }

  const handleExited = useCallback(() => {
    mountedRef.current = false;
    setMounted(false);
    onExitedRef.current?.();
  }, []);

  useEffect(() => {
    if (visible) {
      if (!mountedRef.current) {
        mountedRef.current = true;
        setMounted(true);
      }
      if (reduceMotion) {
        progress.value = 1;
        return;
      }
      progress.value = withDelay(
        delay,
        withTiming(1, {
          duration,
          easing: Easing.out(Easing.cubic),
        })
      );
      return;
    }

    if (!mountedRef.current) return;
    if (reduceMotion) {
      progress.value = 0;
      handleExited();
      return;
    }
    progress.value = withTiming(
      0,
      {
        duration: exitDuration,
        easing: Easing.in(Easing.cubic),
      },
      (finished) => {
        if (finished) {
          scheduleOnRN(handleExited);
        }
      }
    );
  }, [
    visible,
    reduceMotion,
    progress,
    delay,
    duration,
    exitDuration,
    handleExited,
  ]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (from === "none") {
      return { opacity: p };
    }
    if (from === "scale" || from === "scaleTop") {
      const s = 0.94 + p * 0.06;
      return {
        opacity: p,
        transform: [
          { translateY: from === "scaleTop" ? (1 - p) * -distance : 0 },
          { scale: s },
        ],
      };
    }
    const offset = (1 - p) * distance;
    return {
      opacity: p,
      transform: [{ translateY: from === "top" ? -offset : offset }],
    };
  });

  if (!mounted && !visible) {
    return null;
  }

  return (
    <Animated.View
      pointerEvents={visible ? pointerEvents ?? "auto" : "none"}
      needsOffscreenAlphaCompositing={Platform.OS === "android"}
      style={[style, animatedStyle]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
    >
      {visible ? children : lastChildrenRef.current}
    </Animated.View>
  );
}

export default Presence;
