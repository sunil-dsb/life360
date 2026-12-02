import { Animated, Pressable, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useMemo } from "react";

import {
  glassButton,
  GLASS_BUTTON_WASH,
  GLASS_BUTTON_WASH_PURPLE,
  GLASS_RADIUS_MD,
} from "@/shared/theme/glass";
import { GlassSurface } from "./GlassSurface";

type GlassIconButtonProps = ViewProps & {
  icon: keyof typeof Ionicons.glyphMap;
  accessibilityLabel?: string;
  onPress?: () => void;
  size?: number;
  tint?: string;
  buttonSize?: number;
  wash?: "light" | "purple" | "none";
  shape?: "circle" | "rounded";
  disabled?: boolean;
};

export function GlassIconButton({
  icon,
  accessibilityLabel,
  onPress,
  size = 22,
  tint = "#3A3A3E",
  buttonSize = 44,
  wash = "light",
  shape = "circle",
  disabled,
  style,
  ...props
}: GlassIconButtonProps) {
  const scaleAnimValue = useMemo(() => new Animated.Value(1), []);

  const pressIn = useCallback(() => {
    if (disabled) return;
    Animated.timing(scaleAnimValue, {
      toValue: 0.92,
      duration: 80,
      useNativeDriver: true,
    }).start();
  }, [disabled, scaleAnimValue]);

  const pressOut = useCallback(() => {
    if (disabled) return;
    Animated.spring(scaleAnimValue, {
      toValue: 1,
      damping: 20,
      stiffness: 150,
      useNativeDriver: true,
    }).start();
  }, [disabled, scaleAnimValue]);

  const press = useCallback(() => {
    if (disabled) return;
    onPress?.();
  }, [disabled, onPress]);

  // "none" now means a truly plain icon button: no BlurView, no shadow,
  // just the glyph so it sits cleanly over the map or sheet.
  const isPlain = wash === "none";

  const surfaceStyle = useMemo(
    () => [
      wash === "none"
        ? { backgroundColor: "transparent" as const }
        : glassButton(shape === "circle" ? buttonSize / 2 : undefined),
      { width: buttonSize, height: buttonSize },
    ],
    [wash, shape, buttonSize],
  );

  const washColor = useMemo(() => {
    if (isPlain) return undefined;
    return wash === "purple" ? GLASS_BUTTON_WASH_PURPLE : GLASS_BUTTON_WASH;
  }, [isPlain, wash]);

  const borderRadius = useMemo(
    () => (shape === "circle" ? buttonSize / 2 : GLASS_RADIUS_MD),
    [shape, buttonSize],
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      hitSlop={8}
      style={[
        { width: buttonSize, height: buttonSize, borderRadius },
        disabled && { opacity: 0.5 },
        ...(style ? [style] : []),
      ]}
      onPressIn={pressIn}
      onPressOut={pressOut}
      onPress={press}
      disabled={disabled}
      {...props}
    >
      {isPlain ? (
        <Animated.View
          style={[
            { width: buttonSize, height: buttonSize },
            { transform: [{ scale: scaleAnimValue }] },
            { justifyContent: "center", alignItems: "center" },
          ]}
        >
          <Ionicons
            name={icon}
            size={size}
            color={disabled ? "#9CA3AF" : tint}
          />
        </Animated.View>
      ) : (
        <Animated.View
          style={[
            { width: buttonSize, height: buttonSize },
            { transform: [{ scale: scaleAnimValue }] },
          ]}
        >
          <GlassSurface style={surfaceStyle} tint="default" washColor={washColor}>
            <Ionicons
              name={icon}
              size={size}
              color={disabled ? "#9CA3AF" : tint}
            />
          </GlassSurface>
        </Animated.View>
      )}
    </Pressable>
  );
}
