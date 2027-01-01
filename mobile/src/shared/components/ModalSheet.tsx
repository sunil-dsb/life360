/* eslint-disable react-hooks/refs, react-hooks/immutability */
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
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
 * Native-Modal bottom sheet sharing the exact same motion timeline as
 * `GlassSheet`: measures the panel height first, then glides smoothly up in
 * one continuous decelerating curve (`MOTION.easing.sheet`) while the backdrop
 * fades in lockstep.
 */
export function ModalSheet({
  visible,
  onClose,
  children,
  backdropColor = "rgba(15, 9, 30, 0.34)",
  style,
  dismissDisabled = false,
}: ModalSheetProps) {
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useMotionPreference();
  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(visible);
  const pendingOpenRef = useRef(false);
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;

  const progress = useSharedValue(visible ? 1 : 0);
  const readyToShow = useSharedValue(visible ? 1 : 0);
  const panelHeight = useSharedValue(Math.max(240, windowHeight * 0.52));

  const handlePanelLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.round(event.nativeEvent.layout.height);
      if (next <= 0) return;

      if (pendingOpenRef.current) {
        pendingOpenRef.current = false;
        panelHeight.value = next;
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

      if (progress.value >= 0.99) {
        panelHeight.value = next;
      }
    },
    [panelHeight, progress, readyToShow]
  );

  const handleExitFinished = useCallback(() => {
    mountedRef.current = false;
    pendingOpenRef.current = false;
    readyToShow.value = 0;
    setMounted(false);
  }, [readyToShow]);

  useEffect(() => {
    if (visible) {
      if (!mountedRef.current) {
        mountedRef.current = true;
        pendingOpenRef.current = true;
        progress.value = 0;
        readyToShow.value = 0;
        setMounted(true);
        return;
      }
      pendingOpenRef.current = false;
      readyToShow.value = 1;
      cancelAnimation(progress);
      if (reduceMotionRef.current) {
        progress.value = 1;
        return;
      }
      progress.value = withTiming(1, {
        duration: MOTION.duration.sheetIn,
        easing: MOTION.easing.sheet,
      });
      return;
    }

    if (!mountedRef.current) return;
    pendingOpenRef.current = false;
    cancelAnimation(progress);
    if (reduceMotionRef.current) {
      progress.value = 0;
      handleExitFinished();
      return;
    }
    progress.value = withTiming(
      0,
      {
        duration: MOTION.duration.sheetOut,
        easing: MOTION.easing.sheetExit,
      },
      (finished) => {
        if (finished) {
          scheduleOnRN(handleExitFinished);
        }
      }
    );
  }, [visible, progress, readyToShow, handleExitFinished]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, progress.value)),
  }));

  const panelStyle = useAnimatedStyle(() => ({
    opacity: readyToShow.value,
    transform: [{ translateY: Math.max(0, (1 - progress.value) * panelHeight.value) }],
  }));

  return (
    <Modal
      visible={mounted || visible}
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
          onLayout={handlePanelLayout}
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
