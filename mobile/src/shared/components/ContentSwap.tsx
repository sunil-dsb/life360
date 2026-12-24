/* eslint-disable react-hooks/refs, react-hooks/immutability */
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type ContentSwapProps = {
  /**
   * Identifies the current visual state ("loading", "error", "empty",
   * "ready", ...). Only change when the kind of content changes — not when
   * rows update inside the same state.
   */
  stateKey: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  /** Ease measured height between states (default) so panels never jump. */
  animateHeight?: boolean;
  /** Fill the available parent height (screen bodies) instead of wrapping content. */
  fill?: boolean;
  /** Vertical drift while fading, in px. */
  rise?: number;
};

/**
 * Fade-through transition between whole content states (skeleton -> list,
 * loading -> empty, error -> ready). The old state fades out before the new
 * state mounts, then the new state fades/rises in, so nothing appears fully
 * formed in a single frame and there is never a blank flash. Measured height
 * eases from the old state to the new one.
 */
export function ContentSwap({
  stateKey,
  children,
  style,
  contentStyle,
  animateHeight = true,
  fill = false,
  rise = 6,
}: ContentSwapProps) {
  const reduceMotion = useMotionPreference();
  const [renderKey, setRenderKey] = useState(stateKey);

  // Latest props, so an exit that finishes after another state change commits
  // the newest state rather than a stale one.
  const latestRef = useRef({ key: stateKey, node: children });
  latestRef.current = { key: stateKey, node: children };

  // Snapshot of what is currently on screen, used while fading out.
  const renderedNodeRef = useRef<ReactNode>(children);
  const showingCurrent = stateKey === renderKey;
  if (showingCurrent) {
    renderedNodeRef.current = children;
  }
  const content = showingCurrent ? children : renderedNodeRef.current;

  const progress = useSharedValue(1);
  const exitingRef = useRef(false);
  const enterPendingRef = useRef(false);
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);
  const renderKeyRef = useRef(renderKey);
  renderKeyRef.current = renderKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tokenRef.current += 1;
    };
  }, []);

  const handleExitDone = useCallback((token: number) => {
    if (!mountedRef.current || token !== tokenRef.current) return;
    exitingRef.current = false;
    if (latestRef.current.key === renderKeyRef.current) return;
    enterPendingRef.current = true;
    setRenderKey(latestRef.current.key);
  }, []);

  useEffect(() => {
    if (stateKey === renderKey) {
      // Reversed mid-exit (state changed back): retarget from the current
      // opacity instead of popping.
      if (exitingRef.current) {
        exitingRef.current = false;
        tokenRef.current += 1;
        cancelAnimation(progress);
        if (reduceMotion) {
          progress.value = 1;
        } else {
          progress.value = withTiming(1, {
            duration: MOTION.duration.enter,
            easing: MOTION.easing.enter,
          });
        }
      }
      return;
    }

    if (exitingRef.current) return;

    if (reduceMotion) {
      tokenRef.current += 1;
      progress.value = 1;
      setRenderKey(latestRef.current.key);
      return;
    }

    exitingRef.current = true;
    const token = ++tokenRef.current;
    progress.value = withTiming(
      0,
      { duration: MOTION.duration.fast, easing: MOTION.easing.exit },
      (finished) => {
        if (finished) {
          scheduleOnRN(handleExitDone, token);
        }
      }
    );
  }, [handleExitDone, progress, reduceMotion, renderKey, stateKey]);

  // Runs after the new state committed, before paint, while opacity is still
  // 0 from the exit. Starts the fade/rise in.
  useLayoutEffect(() => {
    if (!enterPendingRef.current) return;
    enterPendingRef.current = false;
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, {
      duration: MOTION.duration.enter,
      easing: MOTION.easing.enter,
    });
  }, [progress, reduceMotion, renderKey]);

  const [heightReady, setHeightReady] = useState(false);
  const height = useSharedValue(0);
  const heightReadyRef = useRef(false);
  const lastHeightRef = useRef(0);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!animateHeight) return;
      const next = Math.max(0, Math.round(event.nativeEvent.layout.height));
      if (
        heightReadyRef.current &&
        Math.abs(next - lastHeightRef.current) < 0.5
      ) {
        return;
      }
      lastHeightRef.current = next;
      if (!heightReadyRef.current) {
        heightReadyRef.current = true;
        height.value = next;
        setHeightReady(true);
        return;
      }
      if (reduceMotion) {
        height.value = next;
      } else {
        height.value = withTiming(next, {
          duration: MOTION.duration.layout,
          easing: MOTION.easing.move,
        });
      }
    },
    [animateHeight, height, reduceMotion]
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * rise }],
  }));

  const heightStyle = useAnimatedStyle(() => {
    if (!heightReady) return {};
    return { height: height.value };
  });

  return (
    <Animated.View
      style={[
        styles.base,
        fill && styles.fill,
        style,
        animateHeight && heightReady ? styles.clip : null,
        animateHeight && !fill ? heightStyle : null,
      ]}
    >
      <Animated.View
        pointerEvents={showingCurrent ? "auto" : "none"}
        importantForAccessibility={
          showingCurrent ? "auto" : "no-hide-descendants"
        }
        style={[fill && styles.fill, animatedStyle]}
      >
        <View
          style={[fill && styles.fill, contentStyle]}
          onLayout={animateHeight && !fill ? handleLayout : undefined}
        >
          {content}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignSelf: "stretch",
  },
  clip: {
    overflow: "hidden",
  },
  fill: {
    flex: 1,
  },
});

export default ContentSwap;
