/* eslint-disable react-hooks/refs, react-hooks/immutability */
import { useFocusEffect } from "expo-router";
import {
  BackHandler,
  Pressable,
  StyleSheet,
  View,
  ViewProps,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";
import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";
import { GlassSurface } from "./GlassSurface";

type GlassSheetProps = ViewProps & {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /**
   * Retained for API compatibility; both variants render crisp solid cards
   * with no native blur.
   */
  surface?: "glass" | "solid";
  /** Blocks backdrop tap, swipe-to-dismiss, and hardware back while true (e.g. during SOS countdown). */
  dismissDisabled?: boolean;
  /** Fires after the exit slide has finished and the sheet has unmounted. */
  onClosed?: () => void;
};

/**
 * Unified smooth bottom sheet driven on the UI thread via Reanimated:
 * - Measures the sheet's true height once (invisible for that single layout
 *   pass) before launching ONE continuous decelerating slide (`MOTION.easing.sheet`),
 *   so it never guesses height, stalls mid-flight, or double-jumps on open.
 * - Keeps card opacity solid during the slide while fading the backdrop in lockstep.
 * - Supports fluid downward swipe-to-dismiss with velocity detection.
 */
export function GlassSheet({
  visible,
  onClose,
  onClosed,
  children,
  surface = "glass",
  dismissDisabled = false,
  ...props
}: GlassSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useMotionPreference();

  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(visible);
  const pendingOpenRef = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  const estimatedHeight = Math.max(260, Math.min(windowHeight * 0.52, 460));
  const progress = useSharedValue(visible ? 1 : 0);
  const readyToShow = useSharedValue(visible ? 1 : 0);
  const dragY = useSharedValue(0);
  const dragStartY = useSharedValue(0);
  const sheetHeight = useSharedValue(estimatedHeight);
  const closing = useSharedValue(false);
  const reduceMotionSV = useSharedValue(reduceMotion);

  // Content-driven height easing after the sheet is open so state transitions
  // (e.g. SOS confirm -> countdown) glide smoothly without snapping.
  const [heightReady, setHeightReady] = useState(false);
  const cardHeight = useSharedValue(0);
  const heightReadyRef = useRef(false);
  const lastHeightRef = useRef(0);
  const maxCardHeight = windowHeight * 0.88;

  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measured = Math.round(event.nativeEvent.layout.height);
      const target = Math.min(measured, Math.round(maxCardHeight));
      if (target <= 0) return;

      // First layout pass while opening: lock the exact travel distance and
      // start a single uninterrupted slide-in from off-screen.
      if (pendingOpenRef.current) {
        pendingOpenRef.current = false;
        heightReadyRef.current = true;
        lastHeightRef.current = target;
        sheetHeight.value = target;
        cardHeight.value = target;
        setHeightReady(true);
        readyToShow.value = 1;
        cancelAnimation(progress);
        if (reduceMotionRef.current) {
          progress.value = 1;
        } else {
          progress.value = withTiming(1, {
            duration: MOTION.duration.sheetIn,
            easing: MOTION.easing.sheet,
          });
        }
        return;
      }

      if (
        heightReadyRef.current &&
        Math.abs(target - lastHeightRef.current) < 0.5
      ) {
        return;
      }
      lastHeightRef.current = target;
      if (!heightReadyRef.current) {
        heightReadyRef.current = true;
        sheetHeight.value = target;
        cardHeight.value = target;
        setHeightReady(true);
        return;
      }

      // Only update the travel distance when settled so an async content
      // change never causes a mid-flight jump.
      if (progress.value >= 0.99 && !closing.value) {
        sheetHeight.value = target;
      }

      if (reduceMotion) {
        cardHeight.value = target;
      } else {
        cardHeight.value = withTiming(target, {
          duration: MOTION.duration.layout,
          easing: MOTION.easing.sheet,
        });
      }
    },
    [cardHeight, closing, maxCardHeight, progress, readyToShow, reduceMotion, sheetHeight]
  );

  useEffect(() => {
    reduceMotionSV.value = reduceMotion;
  }, [reduceMotion, reduceMotionSV]);

  const handleCloseFinished = useCallback(() => {
    mountedRef.current = false;
    pendingOpenRef.current = false;
    heightReadyRef.current = false;
    lastHeightRef.current = 0;
    readyToShow.value = 0;
    setHeightReady(false);
    setMounted(false);
    onClosedRef.current?.();
  }, [readyToShow]);

  // Notice: intentionally does NOT depend on `mounted`, so mounting the node
  // never restarts or double-triggers the open animation.
  useEffect(() => {
    if (visible) {
      closing.value = false;
      if (!mountedRef.current) {
        mountedRef.current = true;
        pendingOpenRef.current = true;
        heightReadyRef.current = false;
        lastHeightRef.current = 0;
        dragY.value = 0;
        progress.value = 0;
        readyToShow.value = 0;
        setHeightReady(false);
        setMounted(true);
        return;
      }
      // Reopened mid-exit: smoothly reverse straight back to open.
      pendingOpenRef.current = false;
      readyToShow.value = 1;
      cancelAnimation(progress);
      cancelAnimation(dragY);
      if (reduceMotionRef.current) {
        dragY.value = 0;
        progress.value = 1;
        return;
      }
      dragY.value = withTiming(0, {
        duration: MOTION.duration.sheetIn,
        easing: MOTION.easing.sheet,
      });
      progress.value = withTiming(1, {
        duration: MOTION.duration.sheetIn,
        easing: MOTION.easing.sheet,
      });
      return;
    }

    if (!mountedRef.current) return;
    closing.value = true;
    pendingOpenRef.current = false;
    cancelAnimation(progress);
    cancelAnimation(dragY);

    if (reduceMotionRef.current) {
      progress.value = 0;
      dragY.value = 0;
      handleCloseFinished();
      return;
    }

    const startOffset = dragY.value;
    dragY.value = withTiming(0, {
      duration: MOTION.duration.sheetOut,
      easing: MOTION.easing.sheetExit,
    });
    progress.value = withTiming(
      0,
      {
        duration:
          startOffset > 20
            ? Math.round(MOTION.duration.sheetOut * 0.85)
            : MOTION.duration.sheetOut,
        easing: MOTION.easing.sheetExit,
      },
      (finished) => {
        if (finished && closing.value) {
          scheduleOnRN(handleCloseFinished);
        }
      }
    );
  }, [visible, closing, progress, dragY, readyToShow, handleCloseFinished]);

  // Hardware back dismisses the sheet only while this screen is focused so a
  // sheet left open behind a pushed route (e.g. Location history) never
  // swallows the first back gesture on the top screen.
  useFocusEffect(
    useCallback(() => {
      if (!visible) return undefined;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (dismissDisabled) return true;
        onClose();
        return true;
      });
      return () => sub.remove();
    }, [visible, dismissDisabled, onClose])
  );

  const handleBackdrop = useCallback(() => {
    if (!dismissDisabled) onClose();
  }, [dismissDisabled, onClose]);

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: readyToShow.value,
    transform: [
      {
        translateY: Math.max(
          0,
          (1 - progress.value) * sheetHeight.value + dragY.value
        ),
      },
    ],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, progress.value)),
  }));

  const cardHeightStyle = useAnimatedStyle(() =>
    heightReady ? { height: cardHeight.value } : {}
  );

  const pan = Gesture.Pan()
    .enabled(!dismissDisabled)
    .activeOffsetY([-8, 8])
    .failOffsetX([-14, 14])
    .onStart(() => {
      cancelAnimation(dragY);
      dragStartY.value = dragY.value;
    })
    .onUpdate((e) => {
      const next = dragStartY.value + e.translationY;
      dragY.value = next > 0 ? next : 0;
    })
    .onEnd((e) => {
      const next = dragStartY.value + e.translationY;
      const dismissThreshold = Math.min(
        180,
        Math.max(80, sheetHeight.value * 0.28)
      );

      if (next > dismissThreshold || e.velocityY > 650) {
        scheduleOnRN(onClose);
        return;
      }
      if (reduceMotionSV.value) {
        dragY.value = 0;
        return;
      }
      dragY.value = withSpring(0, MOTION.sheetSpring);
    });

  if (!mounted && !visible) {
    return null;
  }

  return (
    <>
      <Animated.View
        pointerEvents={visible ? "auto" : "none"}
        style={[styles.backdrop, backdropStyle]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={visible ? handleBackdrop : undefined}
          disabled={!visible}
          accessible={false}
        />
      </Animated.View>

      {/* True overlay: absolute-fill, pinned to the bottom edge above map controls. */}
      <View
        style={[styles.wrapper, ...(props.style ? [props.style] : [])]}
        pointerEvents="box-none"
      >
        <View style={styles.safeArea} pointerEvents="box-none">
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
    backgroundColor: "rgba(15, 9, 30, 0.34)",
    zIndex: 20,
    // Do NOT set Android `elevation` on a translucent full-screen backdrop:
    // it casts a visible rectangular shadow inset inside the screen edges
    // and can interfere with touch hit-testing against the sheet card.
  },
  wrapper: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    pointerEvents: "box-none",
    // Above map chrome via zIndex only; only the opaque card casts elevation.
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
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 18,
  },
  solidCardContent: {
    width: "100%",
  },
  heightClip: {
    overflow: "hidden",
  },
});
