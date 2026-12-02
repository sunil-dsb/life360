import { Animated, Pressable, StyleSheet, ViewProps } from "react-native";
import React, { useCallback, useMemo } from "react";

import {
  glassButton,
  GLASS_BUTTON_WASH,
  GLASS_BUTTON_WASH_PURPLE,
} from "@/shared/theme/glass";
import { GlassSurface } from "./GlassSurface";

type GlassPillProps = ViewProps & {
  children: React.ReactNode;
  onPress?: () => void;
  wash?: "light" | "purple";
  disabled?: boolean;
};

export function GlassPill({
  children,
  onPress,
  wash = "light",
  disabled,
  style,
  ...props
}: GlassPillProps) {
  const scaleAnimValue = useMemo(() => new Animated.Value(1), []);

  const pressIn = useCallback(() => {
    if (disabled) return;
    Animated.timing(scaleAnimValue, {
      toValue: 0.94,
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

  const washColor = useMemo(
    () => (wash === "purple" ? GLASS_BUTTON_WASH_PURPLE : GLASS_BUTTON_WASH),
    [wash],
  );

  return (
    <Pressable
      onPressIn={pressIn}
      onPressOut={pressOut}
      onPress={press}
      disabled={disabled}
      style={[
        styles.pill,
        ...(style ? [style] : []),
      ]}
      {...props}
    >
      <Animated.View
        style={[
          { transform: [{ scale: scaleAnimValue }] },
        ]}
      >
        <GlassSurface
          style={[
            glassButton(),
            styles.glass,
            { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
          ]}
          tint="default"
          washColor={washColor}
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
