import React, { useCallback, useMemo } from "react";
import {
  Animated,
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useMotionPreference } from "@/shared/motion/MotionProvider";

type PressScaleProps = Omit<PressableProps, "style" | "children"> & {
  children?: React.ReactNode;
  /** Layout / hit-area style applied to the Pressable wrapper. */
  containerStyle?: StyleProp<ViewStyle>;
  /** Style applied to the animated content view (background, padding, size). */
  style?: StyleProp<ViewStyle>;
  pressedScale?: number;
  reduceMotion?: boolean;
};

/**
 * Pressable with a subtle spring scale on press, matching the feedback used
 * by GlassButton. Used for onboarding controls (segmented tabs, back button,
 * icon tiles, scan button).
 */
export function PressScale({
  children,
  containerStyle,
  style,
  pressedScale = 0.95,
  reduceMotion = false,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: PressScaleProps) {
  const scale = useMemo(() => new Animated.Value(1), []);
  const systemReduceMotion = useMotionPreference();
  const reduce = reduceMotion || systemReduceMotion;

  const handlePressIn = useCallback(
    (event: GestureResponderEvent) => {
      if (!disabled && !reduce) {
        Animated.timing(scale, {
          toValue: pressedScale,
          duration: 90,
          useNativeDriver: true,
        }).start();
      }
      onPressIn?.(event);
    },
    [disabled, onPressIn, pressedScale, reduce, scale]
  );

  const handlePressOut = useCallback(
    (event: GestureResponderEvent) => {
      if (!disabled && !reduce) {
        Animated.spring(scale, {
          toValue: 1,
          damping: 18,
          stiffness: 180,
          useNativeDriver: true,
        }).start();
      } else {
        scale.setValue(1);
      }
      onPressOut?.(event);
    },
    [disabled, onPressOut, reduce, scale]
  );

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={containerStyle}
      {...rest}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}
