import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useMemo } from "react";

import {
  GLASS_BUTTON_WASH,
  GLASS_PURPLE,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_INK_ON_PURPLE,
  GLASS_RADIUS_MD,
  GLASS_RED,
} from "@/shared/theme/glass";

type GlassButtonVariant = "primary" | "secondary" | "danger";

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
  radius = GLASS_RADIUS_MD,
  accessibilityLabel,
  style,
  ...props
}: GlassButtonProps) {
  const isDisabled = disabled || loading || !onPress;

  const scaleAnimValue = useMemo(() => new Animated.Value(1), []);

  const pressIn = useCallback(() => {
    if (isDisabled) return;
    Animated.timing(scaleAnimValue, {
      toValue: 0.94,
      duration: 80,
      useNativeDriver: true,
    }).start();
  }, [isDisabled, scaleAnimValue]);

  const pressOut = useCallback(() => {
    if (isDisabled) return;
    Animated.spring(scaleAnimValue, {
      toValue: 1,
      damping: 20,
      stiffness: 150,
      useNativeDriver: true,
    }).start();
  }, [isDisabled, scaleAnimValue]);

  const press = useCallback(() => {
    if (isDisabled) return;
    onPress?.();
  }, [isDisabled, onPress]);

  const config = useMemo(() => {
    switch (variant) {
      case "primary":
        return {
          wash: GLASS_PURPLE,
          textColor: GLASS_INK_ON_PURPLE,
        };
      case "danger":
        return {
          wash: GLASS_RED,
          textColor: GLASS_INK_ON_PURPLE,
        };
      default: // secondary
        return {
          wash: GLASS_BUTTON_WASH,
          textColor: GLASS_INK,
        };
    }
  }, [variant]);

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
          { transform: [{ scale: scaleAnimValue }] },
          styles.inner,
          !fullWidth && styles.innerAutoWidth,
          {
            backgroundColor: isDisabled
              ? "rgba(124, 58, 237, 0.10)"
              : config.wash,
            borderRadius: radius,
            overflow: "hidden",
            opacity: 1,
          },
        ]}
      >
        <View style={styles.row}>
          {icon && (
            <Ionicons
              name={icon}
              size={iconSize}
              color={isDisabled ? GLASS_INK_MUTED : config.textColor}
              style={styles.icon}
            />
          )}
          {loading ? (
            <ActivityIndicator
              size="small"
              color={isDisabled ? GLASS_INK_MUTED : config.textColor}
              style={styles.spinner}
            />
          ) : (
            <View style={styles.childrenWrap}>
              {typeof children === "string" ? (
                <Text
                  style={[
                    styles.text,
                    {
                      color: isDisabled ? GLASS_INK_MUTED : config.textColor,
                    },
                  ]}
                >
                  {children}
                </Text>
              ) : (
                children
              )}
            </View>
          )}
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
    marginRight: 4,
  },
  text: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  spinner: {
    marginLeft: 4,
  },
});
