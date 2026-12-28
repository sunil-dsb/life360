/* eslint-disable react-hooks/refs, react-hooks/immutability */
import { BackHandler, StyleSheet, TouchableWithoutFeedback, View, ViewProps, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { Easing, Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";
import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";
import { GlassSurface } from "./GlassSurface";

type GlassSheetProps = ViewProps & {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Snap points as fractions of window height. Defaults to content height clamped to 88%. */
  snapPoints?: number[];
  /**
   * "glass" keeps the existing frosted surface. "solid" renders an opaque
   * white card for content-heavy sheets that need crisp contrast over the map.
   */
  surface?: "glass" | "solid";
  /** Blocks backdrop tap, swipe-to-dismiss, and hardware back while true (e.g. during SOS countdown). */
  dismissDisabled?: boolean;
  /** Fires after the exit slide has finished and the sheet has unmounted. */
  onClosed?: () => void;
};

const CLOSE_DURATION = 220;
const OPEN_DURATION = 260;

export function GlassSheet({ visible, onClose, onClosed, children, snapPoints: propsSnapPoints, surface = "glass", dismissDisabled = false, ...props }: GlassSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useMotionPreference();
  const [shouldRender, setShouldRender] = useState(visible);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  const translateY = useSharedValue(windowHeight);
  const startY = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const closing = useSharedValue(false);
  const reduceMotionSV = useSharedValue(reduceMotion);
  const renderedRef = useRef(visible);
  renderedRef.current = shouldRender;

  // Content-driven height: when the body switches between loading, empty,
  // error and ready states, the card's top edge eases to the new size instead
  // of jumping in one frame.
  const [heightReady, setHeightReady] = useState(false);
  const cardHeight = useSharedValue(0);
  const heightReadyRef = useRef(false);
  const lastHeightRef = useRef(0);
  const maxCardHeight = windowHeight * 0.88;

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measured = Math.round(event.nativeEvent.layout.height);
      const target = Math.min(measured, Math.round(maxCardHeight));
      if (
        heightReadyRef.current &&
        Math.abs(target - lastHeightRef.current) < 0.5
      ) {
        return;
      }
      lastHeightRef.current = target;
      if (!heightReadyRef.current) {
        heightReadyRef.current = true;
        cardHeight.value = target;
        setHeightReady(true);
        return;
      }
      if (reduceMotion) {
        cardHeight.value = target;
      } else {
        cardHeight.value = withTiming(target, {
          duration: MOTION.duration.layout,
          easing: MOTION.easing.move,
        });
      }
    },
    [cardHeight, maxCardHeight, reduceMotion]
  );

  useEffect(() => {
    reduceMotionSV.value = reduceMotion;
  }, [reduceMotion, reduceMotionSV]);

  const snapPoints = useMemo(() => {
    const points = propsSnapPoints ?? [];
    if (points.length > 0) return points.map((p) => windowHeight * (1 - p));
    return [windowHeight * 0.12]; // expanded point = bottom 12% exposed
  }, [windowHeight, propsSnapPoints]);

  const handleCloseFinished = useCallback(() => {
    renderedRef.current = false;
    heightReadyRef.current = false;
    lastHeightRef.current = 0;
    setHeightReady(false);
    setShouldRender(false);
    onClosedRef.current?.();
  }, []);

  // Open: mount first, then animate in. Close: animate out, then unmount.
  useEffect(() => {
    if (visible) {
      closing.value = false;
      if (renderedRef.current) return undefined;
      const renderId = setTimeout(() => setShouldRender(true), 0);
      return () => clearTimeout(renderId);
    }

    if (!renderedRef.current) return undefined;
    closing.value = true;
    const duration = reduceMotion ? 0 : CLOSE_DURATION;
    translateY.value = withTiming(
      windowHeight,
      { duration, easing: Easing.in(Easing.cubic) },
      (finished) => {
        // Worklet callback: hop back to JS only after the exit truly finishes.
        if (finished && closing.value) {
          scheduleOnRN(handleCloseFinished);
        }
      }
    );
    return undefined;
  }, [
    visible,
    windowHeight,
    reduceMotion,
    closing,
    translateY,
    handleCloseFinished,
  ]);

  // Enter animation: slide in from off-screen once the node exists, and
  // retarget if the sheet is reopened while its exit is still running.
  useEffect(() => {
    if (!visible || !shouldRender) return;
    closing.value = false;
    const duration = reduceMotion ? 0 : OPEN_DURATION;
    translateY.value = withTiming(0, {
      duration,
      easing: Easing.out(Easing.cubic),
    });
  }, [visible, shouldRender, reduceMotion, closing, translateY]);

  // Back button dismisses the sheet without leaving the route. The `visible`
  // effect above owns the exit animation, so this only asks the parent to close.
  useEffect(() => {
    if (!visible) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (dismissDisabled) return true;
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, dismissDisabled, onClose]);

  const handleBackdrop = useCallback(() => {
    if (!dismissDisabled) onClose();
  }, [dismissDisabled, onClose]);

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: interpolate(translateY.value, [0, windowHeight], [1, 0], Extrapolation.CLAMP),
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateY.value,
      [0, Math.max(1, windowHeight * 0.6)],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  const cardHeightStyle = useAnimatedStyle(() =>
    heightReady ? { height: cardHeight.value } : {}
  );

  const pan = Gesture.Pan()
    .enabled(!dismissDisabled)
    .activeOffsetY([-8, 8])
    .failOffsetX([-14, 14])
    .onStart(() => {
      // Remember the resting offset so the gesture is relative to it instead of
      // always starting from the fully open position.
      startY.value = translateY.value;
    })
    .onUpdate((e) => {
      const next = startY.value + e.translationY;
      const bottomLimit = -contentHeight.value;
      let target = next;
      if (next > 0) {
        target = next * 0.45; // downward rubber band
      } else if (next < bottomLimit) {
        target = bottomLimit + (next - bottomLimit) * 0.25; // upward rubber band
      }
      translateY.value = target;
    })
    .onEnd((e) => {
      // Absolute offset from the fully open position, used for both thresholds.
      const next = startY.value + e.translationY;
      const expandedY = snapPoints[0];
      const dismissThreshold = Math.max(contentHeight.value * 0.3, windowHeight * 0.18);

      if (next > dismissThreshold || e.velocityY > 800) {
        // Dismiss. The gesture callback is a worklet, so `onClose` (a parent
        // prop defined on the RN runtime) must be scheduled, not called.
        scheduleOnRN(onClose);
        return;
      }
      if (reduceMotionSV.value) {
        translateY.value = next > expandedY * 0.5 ? expandedY : 0;
        return;
      }
      const anim = next > expandedY * 0.5
        ? withSpring(expandedY, { damping: 22, stiffness: 180 })
        : withSpring(0, { damping: 22, stiffness: 180 });
      translateY.value = anim;
    });

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      <TouchableWithoutFeedback onPress={visible ? handleBackdrop : undefined}>
        <Animated.View style={[styles.backdrop, backdropStyle]} />
      </TouchableWithoutFeedback>

      {/* True overlay: absolute-fill, pinned to the bottom edge. */}
      <View style={[styles.wrapper, ...(props.style ? [props.style] : [])]}>
        <StatusBar style="dark" />
        <View style={styles.safeArea}>
          <GestureDetector gesture={pan}>
            <Animated.View
              style={[
                styles.card,
                surface === "solid" && styles.solidCard,
                sheetStyle,
                heightReady && styles.heightClip,
                cardHeightStyle,
                ...(props.style ? [props.style] : []),
              ]}
              onLayout={(e) => {
                // Shared value so the gesture worklets read the live height.
                contentHeight.value = e.nativeEvent.layout.height;
              }}
            >
              {surface === "solid" ? (
                <View
                  style={[
                    styles.solidCardContent,
                    { paddingBottom: insets.bottom },
                  ]}
                  onLayout={handleContentLayout}
                >
                  {children}
                </View>
              ) : (
                <GlassSurface
                  style={[glassSheet(), { paddingBottom: insets.bottom }]}
                  onLayout={handleContentLayout}
                >
                  {children}
                </GlassSurface>
              )}
            </Animated.View>
          </GestureDetector>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.32)",
    zIndex: 20,
  },
  wrapper: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    pointerEvents: "box-none",
    // Above map chrome that carries its own z-index (for example the map
    // filter button at z-index 5), below popover dismiss layers (40 and up).
    zIndex: 21,
  },
  safeArea: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "transparent",
    pointerEvents: "box-none",
  },
  card: {
    width: "100%",
    maxHeight: "88%",
    borderRadius: 0,
    overflow: "hidden",
  },
  solidCard: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 18,
  },
  solidCardContent: {
    width: "100%",
  },
  heightClip: {
    overflow: "hidden",
  },
});