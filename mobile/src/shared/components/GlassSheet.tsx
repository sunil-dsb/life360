import { BackHandler, StyleSheet, TouchableWithoutFeedback, View, ViewProps, useWindowDimensions } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { Easing, Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";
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
};

const CLOSE_DURATION = 220;
const OPEN_DURATION = 260;

export function GlassSheet({ visible, onClose, children, snapPoints: propsSnapPoints, surface = "glass", dismissDisabled = false, ...props }: GlassSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [shouldRender, setShouldRender] = useState(visible);

  const translateY = useSharedValue(windowHeight);
  const startY = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const closing = useSharedValue(false);

  const snapPoints = useMemo(() => {
    const points = propsSnapPoints ?? [];
    if (points.length > 0) return points.map((p) => windowHeight * (1 - p));
    return [windowHeight * 0.12]; // expanded point = bottom 12% exposed
  }, [windowHeight, propsSnapPoints]);

  // Open: mount first, then animate in. Close: animate out, then unmount.
  useEffect(() => {
    if (visible) {
      closing.value = false;
      const renderId = setTimeout(() => setShouldRender(true), 0);
      return () => clearTimeout(renderId);
    }

    closing.value = true;
    translateY.value = withTiming(windowHeight, { duration: CLOSE_DURATION }, (finished) => {
      // This callback is a worklet: it runs on the UI runtime, so React state
      // has to hop back to the RN runtime with `scheduleOnRN`. `finished` is
      // false when the animation gets cancelled by a re-open, and `closing`
      // guards against unmounting a sheet that opened again in the meantime.
      if (finished && closing.value) {
        scheduleOnRN(setShouldRender, false);
      }
    });
    return undefined;
  }, [visible]);

  // Enter animation: slide in from off-screen once the node exists.
  useEffect(() => {
    if (!shouldRender) return;
    // eslint-disable-next-line react-hooks/immutability
    translateY.value = withTiming(0, {
      duration: OPEN_DURATION,
      easing: Easing.out(Easing.cubic),
    });
  }, [shouldRender]);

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
      // eslint-disable-next-line react-hooks/immutability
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
      const anim = next > expandedY * 0.5
        ? withSpring(expandedY, { damping: 22, stiffness: 180 })
        : withSpring(0, { damping: 22, stiffness: 180 });
      // eslint-disable-next-line react-hooks/immutability
      translateY.value = anim;
    });

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      <TouchableWithoutFeedback onPress={handleBackdrop}>
        <View style={styles.backdrop} />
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
                >
                  {children}
                </View>
              ) : (
                <GlassSurface
                  style={[glassSheet(), { paddingBottom: insets.bottom }]}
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
  },
  wrapper: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    pointerEvents: "box-none",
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
});