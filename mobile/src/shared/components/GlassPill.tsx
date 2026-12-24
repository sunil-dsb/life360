import { Animated, Pressable, StyleSheet, ViewProps } from "react-native";
import React, { useCallback, useMemo } from "react";

import {
  buttonGlassOverlay,
  buttonHalo,
  glassButton,
} from "@/shared/theme/glass";
import { GlassSurface } from "./GlassSurface";

type GlassPillProps = ViewProps & {
  children: React.ReactNode;
  onPress?: () => void;
  wash?: "light" | "purple" | "rose";
  disabled?: boolean;
  compact?: boolean;
};

export function GlassPill({
  children,
  onPress,
  wash = "light",
  disabled,
  compact = false,
  style,
  ...props
}: GlassPillProps) {
  const scaleAnimValue = useMemo(() => new Animated.Value(1), []);

  const pressIn = useCallback(() => {
    if (disabled) return;
    Animated.timing(scaleAnimValue, {
      toValue: 0.955,
      duration: 80,
      useNativeDriver: true,
    }).start();
  }, [disabled, scaleAnimValue]);

  const pressOut = useCallback(() => {
    Animated.spring(scaleAnimValue, {
      toValue: 1,
      damping: 20,
      stiffness: 150,
      useNativeDriver: true,
    }).start();
  }, [scaleAnimValue]);

  const press = useCallback(() => {
    if (disabled) return;
    onPress?.();
  }, [disabled, onPress]);

  const haloStyle = useMemo(() => {
    if (disabled) return buttonHalo("disabled");
    if (wash === "purple") return buttonHalo("primary");
    if (wash === "rose") return buttonHalo("rose");
    return buttonHalo("secondary");
  }, [disabled, wash]);

  const overlayStyle = useMemo(() => buttonGlassOverlay(wash), [wash]);

  return (
    <Pressable
      onPressIn={pressIn}
      onPressOut={pressOut}
      onPress={press}
      disabled={disabled}
      style={[
        styles.pill,
        disabled && styles.disabled,
        ...(style ? [style] : []),
      ]}
      {...props}
    >
      <Animated.View
        style={[
          styles.scaleWrap,
          haloStyle,
          { transform: [{ scale: scaleAnimValue }] },
        ]}
      >
        <GlassSurface
          style={[
            glassButton(999),
            styles.glass,
            {
              paddingHorizontal: compact ? 12 : 16,
              paddingVertical: compact ? 9 : 10,
              gap: compact ? 4 : 6,
            },
          ]}
          tint="default"
          washStyle={overlayStyle}
        >
          {children}
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}

GlassPill.displayName = "GlassPill";

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
  },
  disabled: {
    opacity: 0.65,
  },
  scaleWrap: {
    borderRadius: 999,
  },
  glass: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    overflow: "hidden",
  },
});
