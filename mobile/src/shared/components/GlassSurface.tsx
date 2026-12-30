import { StyleSheet, View, ViewProps } from "react-native";
import React from "react";

import { glassSurface } from "@/shared/theme/glass";

/**
 * Crisp opaque floating surface with soft shadow elevation.
 * Native blur has been removed for sharp legibility and smooth Android frame
 * pacing over the live map.
 */
type GlassSurfaceProps = ViewProps & {
  /** Retained for API compatibility; blur is disabled. */
  intensity?: number;
  tint?: "light" | "dark" | "default";
  /** Retained for API compatibility; blur is disabled. */
  blurTargetRef?: React.RefObject<React.ElementRef<typeof View> | null>;
  /** Optional solid/tinted color wash drawn behind children. */
  washColor?: string;
  /** Optional style (e.g. gradient + bevel) drawn behind children. */
  washStyle?: ViewProps["style"];
};

export function GlassSurface({
  children,
  style,
  tint = "default",
  washColor,
  washStyle,
  intensity: _intensity,
  blurTargetRef: _blurTargetRef,
  ...props
}: GlassSurfaceProps) {
  const surfaceStyle = [glassSurface(tint), ...(style ? [style] : [])];
  const wash = washColor ? { backgroundColor: washColor } : null;
  const hasOverlay = Boolean(wash || washStyle);

  return (
    <View style={surfaceStyle} {...props}>
      {hasOverlay ? (
        <View style={[StyleSheet.absoluteFill, wash, washStyle]} pointerEvents="none" />
      ) : null}
      {children}
    </View>
  );
}
