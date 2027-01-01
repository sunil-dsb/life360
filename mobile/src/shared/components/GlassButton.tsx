import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useMemo } from "react";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import {
  BUTTON_ACCENT_PURPLE,
  BUTTON_INK_DARK,
  BUTTON_INK_MUTED,
  BUTTON_INK_ROSE,
  BUTTON_RADIUS,
  buttonHalo,
  buttonSurface,
  GLASS_INK_ON_PURPLE,
} from "@/shared/theme/glass";

type GlassButtonVariant = "primary" | "secondary" | "danger" | "rose";

type GlassButtonProps = ViewProps & {
  children: React.ReactNode;
  onPress?: () => void;
  /** Button variant. `primary` is purple-wash CTAs used across the app. */
  variant?: GlassButtonVariant;
  /** Size of a leading icon when `children` is just an icon or starts with one. */
  iconSize?: number;
  /** Leading Ionicons icon. */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Show a loading spinner inside the button and disable presses. */
  loading?: boolean;
  disabled?: boolean;
  /** Full-width button. Defaults to true. */
  fullWidth?: boolean;
  /** Override the button's width. Ignored when fullWidth. */
  width?: number | string;
  /** Override the min height. Defaults to 50. */
  height?: number;
  /** Override border radius. Defaults to GLASS_RADIUS_MD. */
  radius?: number;
  accessibilityLabel?: string;
};

export function GlassButton({
  children,
  onPress,
  variant = "primary",
  iconSize = 20,
  icon,
  loading = false,
  disabled,
  fullWidth = true,
  width,
  height = 50,
  radius = BUTTON_RADIUS,
  accessibilityLabel,
  style,
  ...props
}: GlassButtonProps) {
  const isDisabled = disabled || loading || !onPress;
  const reduceMotion = useMotionPreference();

  const scaleAnimValue = useMemo(() => new Animated.Value(1), []);

  const pressIn = useCallback(() => {
    if (isDisabled || reduceMotion) return;
    Animated.timing(scaleAnimValue, {
      toValue: 0.955,
      duration: 90,
      useNativeDriver: true,
    }).start();
  }, [isDisabled, reduceMotion, scaleAnimValue]);

  const pressOut = useCallback(() => {
    // Always release, even if `onPress` immediately flipped loading/disabled:
    // otherwise the button stays visibly pressed until its next interaction.
    if (reduceMotion) {
      scaleAnimValue.stopAnimation();
      scaleAnimValue.setValue(1);
      return;
    }
    Animated.spring(scaleAnimValue, {
      toValue: 1,
      damping: 20,
      stiffness: 150,
      useNativeDriver: true,
    }).start();
  }, [reduceMotion, scaleAnimValue]);

  const press = useCallback(() => {
    if (isDisabled) return;
    onPress?.();
  }, [isDisabled, onPress]);

  const textColor = useMemo(() => {
    if (isDisabled) return BUTTON_INK_MUTED;
    switch (variant) {
      case "primary":
      case "danger":
        return GLASS_INK_ON_PURPLE;
      case "rose":
        return BUTTON_INK_ROSE;
      default:
        return BUTTON_INK_DARK;
    }
  }, [isDisabled, variant]);

  const iconColor = useMemo(() => {
    if (isDisabled) return BUTTON_INK_MUTED;
    if (variant === "secondary") return BUTTON_ACCENT_PURPLE;
    return textColor;
  }, [isDisabled, variant, textColor]);

  const containerStyle = useMemo(() => {
    const base: ViewProps["style"] = [
      styles.container,
      { width: fullWidth ? "100%" : width ?? "auto", height, borderRadius: radius },
      ...(style ? [style] : []),
    ];
    return base;
  }, [fullWidth, width, height, radius, style]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: isDisabled }}
      hitSlop={8}
      style={containerStyle}
      onPressIn={pressIn}
      onPressOut={pressOut}
      onPress={press}
      disabled={isDisabled}
      {...props}
    >
      <Animated.View
        style={[
          styles.haloWrap,
          { borderRadius: radius, transform: [{ scale: scaleAnimValue }] },
          isDisabled ? buttonHalo("disabled") : buttonHalo(variant),
        ]}
      >
        <View
          style={[
            styles.inner,
            !fullWidth && styles.innerAutoWidth,
            isDisabled ? buttonSurface("disabled") : buttonSurface(variant),
            { borderRadius: radius, overflow: "hidden" },
          ]}
        >
          <View style={styles.row}>
            {icon && (
              <Ionicons
                name={icon}
                size={iconSize}
                color={iconColor}
                style={styles.icon}
              />
            )}
            <View style={styles.childrenWrap}>
              {loading ? (
                <ActivityIndicator
                  size="small"
                  color={textColor}
                  style={styles.spinner}
                />
              ) : null}
              {typeof children === "string" ? (
                <Text
                  style={[
                    styles.text,
                    { color: textColor },
                  ]}
                >
                  {children}
                </Text>
              ) : (
                children
              )}
            </View>
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
}

GlassButton.displayName = "GlassButton";

const styles = StyleSheet.create({
  container: {
    alignSelf: "stretch",
  },
  haloWrap: {
    flex: 1,
  },
  inner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  innerAutoWidth: {
    paddingHorizontal: 16,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  childrenWrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  icon: {
    marginRight: 2,
  },
  text: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  spinner: {
    marginRight: 2,
  },
});
