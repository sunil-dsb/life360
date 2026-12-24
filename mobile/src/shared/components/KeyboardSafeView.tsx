import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  StyleSheet,
  View,
  type KeyboardEvent,
  type ScrollViewInstance,
  type ViewProps,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type ViewRefTarget = React.ComponentRef<typeof View>;

/**
 * Measures how many dp the active soft keyboard overlaps the bottom of
 * `containerRef` in window coordinates. Returns 0 when the OS already resized
 * the window (e.g. non-edge-to-edge adjustResize) and returns the exact IME
 * height above the container bottom on edge-to-edge Android / iOS.
 */
export function useKeyboardOverlap(
  containerRef: React.RefObject<ViewRefTarget | null>
): number {
  const [overlap, setOverlap] = useState(0);

  useEffect(() => {
    let active = true;
    let rafId: number | null = null;

    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const updateFromEvent = (event: KeyboardEvent) => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!active) return;

        const screenY = event.endCoordinates?.screenY ?? 0;
        const fallbackHeight = event.endCoordinates?.height ?? 0;
        const node = containerRef.current;

        if (!node || typeof node.measureInWindow !== "function") {
          setOverlap(Math.max(0, Math.round(fallbackHeight)));
          return;
        }

        node.measureInWindow((_x: number, y: number, _w: number, height: number) => {
          if (!active) return;
          if (height <= 0 || screenY <= 0) {
            setOverlap(Math.max(0, Math.round(fallbackHeight)));
            return;
          }
          const next = Math.max(0, Math.round(y + height - screenY));
          setOverlap(next);
        });
      });
    };

    const handleHide = () => {
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (active) setOverlap(0);
    };

    const showSub = Keyboard.addListener(showEvent, updateFromEvent);
    const hideSub = Keyboard.addListener(hideEvent, handleHide);
    const changeSub =
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardWillChangeFrame", updateFromEvent)
        : null;

    return () => {
      active = false;
      if (rafId != null) cancelAnimationFrame(rafId);
      showSub.remove();
      hideSub.remove();
      changeSub?.remove();
    };
  }, [containerRef]);

  return overlap;
}

/**
 * Schedules a smooth scroll once the soft keyboard is actually visible (or
 * after the keyboard animation settles for an already-open keyboard), instead
 * of guessing a fixed delay from focus time.
 */
export function useKeyboardFocusScroll(
  scrollRef: React.RefObject<ScrollViewInstance | null>,
  delayMs = 0
): (target?: "end" | number) => void {
  const pendingRef = useRef<{ target: "end" | number } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const runPending = useCallback(() => {
    clearTimer();
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) return;
    const node = scrollRef.current;
    if (!node) return;
    if (pending.target === "end") {
      node.scrollToEnd({ animated: true });
    } else {
      node.scrollTo({ y: Math.max(0, pending.target), animated: true });
    }
  }, [clearTimer, scrollRef]);

  const scheduleRun = useCallback(
    (delay: number) => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        requestAnimationFrame(runPending);
      }, Math.max(0, delay));
    },
    [clearTimer, runPending]
  );

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => {
      if (!pendingRef.current) return;
      // iOS fires "will show" before the keyboard finishes moving; wait for
      // the keyboard curve to settle before asking the list to scroll.
      scheduleRun(Platform.OS === "ios" ? 220 : 32);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      pendingRef.current = null;
      clearTimer();
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      clearTimer();
    };
  }, [clearTimer, scheduleRun]);

  return useCallback(
    (target: "end" | number = "end") => {
      pendingRef.current = { target };
      const alreadyVisible =
        typeof Keyboard.isVisible === "function" ? Keyboard.isVisible() : false;
      if (alreadyVisible) {
        scheduleRun(Math.max(48, delayMs));
      }
    },
    [delayMs, scheduleRun]
  );
}

type KeyboardSafeViewProps = ViewProps & {
  children: React.ReactNode;
};

/**
 * Full-height wrapper that follows the keyboard with an animated bottom inset.
 * The inset is driven on the UI thread so content glides with the keyboard
 * instead of snapping after `keyboardDidShow`.
 */
export function KeyboardSafeView({
  children,
  style,
  ...props
}: KeyboardSafeViewProps) {
  const containerRef = useRef<ViewRefTarget>(null);
  const overlap = useKeyboardOverlap(containerRef);
  const reduceMotion = useMotionPreference();
  const inset = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion || overlap === 0) {
      inset.value = withTiming(overlap, {
        duration: reduceMotion ? 0 : MOTION.duration.exit,
      });
      return;
    }
    inset.value = withTiming(overlap, {
      duration: MOTION.duration.layout,
    });
  }, [inset, overlap, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    paddingBottom: inset.value,
  }));

  return (
    <Animated.View
      ref={containerRef}
      collapsable={false}
      style={[styles.base, style, animatedStyle]}
      {...props}
    >
      {children}
    </Animated.View>
  );
}

KeyboardSafeView.displayName = "KeyboardSafeView";

const styles = StyleSheet.create({
  base: {
    flex: 1,
  },
});
