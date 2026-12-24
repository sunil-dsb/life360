/* eslint-disable react-hooks/set-state-in-effect */
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

type ModalSheetProps = {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  backdropColor?: string;
  style?: StyleProp<ViewStyle>;
  /** Disable backdrop/back dismissal (e.g. blocking permission sheet). */
  dismissDisabled?: boolean;
};

/**
 * Native-Modal bottom sheet with a proper shared timeline: backdrop fades
 * while the panel slides from the bottom, stays mounted through exit, and
 * snaps instantly under reduce motion. Children should render their own
 * sheet surface; this component provides positioning and motion only.
 */
export function ModalSheet({
  visible,
  onClose,
  children,
  backdropColor = "rgba(15, 9, 30, 0.38)",
  style,
  dismissDisabled = false,
}: ModalSheetProps) {
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useMotionPreference();
  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(visible);
  const progress = useSharedValue(visible ? 0 : 1);
  const panelHeight = useSharedValue(Math.max(240, windowHeight * 0.55));

  useEffect(() => {
    if (visible) {
      const wasHidden = !mountedRef.current;
      mountedRef.current = true;
      if (!mounted) setMounted(true);
      if (wasHidden) {
        // Reopening after a completed exit: start off-screen again before
        // the Modal becomes visible on the next render.
        progress.value = 0;
      }
      if (reduceMotion) {
        progress.value = 1;
        return;
      }
      progress.value = withTiming(1, {
        duration: MOTION.duration.sheetIn,
        easing: MOTION.easing.enter,
      });
      return;
    }
    if (!mountedRef.current) return;
    if (reduceMotion) {
      progress.value = 0;
      mountedRef.current = false;
      setMounted(false);
      return;
    }
    progress.value = withTiming(
      0,
      {
        duration: MOTION.duration.sheetOut,
        easing: MOTION.easing.exit,
      },
      (finished) => {
        if (finished) {
          mountedRef.current = false;
          scheduleOnRN(setMounted, false);
        }
      }
    );
  }, [visible, reduceMotion, progress, mounted]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * panelHeight.value }],
  }));

  const isShown = mounted;

  return (
    <Modal
      visible={isShown}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (!dismissDisabled) onClose();
      }}
    >
      <View style={styles.root} pointerEvents="box-none">
        <Animated.View
          pointerEvents={dismissDisabled ? "none" : "auto"}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: backdropColor },
            backdropStyle,
          ]}
        >
          {!dismissDisabled ? (
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
            />
          ) : null}
        </Animated.View>
        <Animated.View
          style={[styles.panelWrap, style, panelStyle]}
          onLayout={(event) => {
            const next = Math.round(event.nativeEvent.layout.height);
            if (next > 0) panelHeight.value = next;
          }}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  panelWrap: {
    width: "100%",
  },
});

export default ModalSheet;
