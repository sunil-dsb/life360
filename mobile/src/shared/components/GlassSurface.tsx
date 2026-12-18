import { StyleSheet, View, ViewProps } from "react-native";
import { BlurView } from "expo-blur";
import React from "react";

import { glassSurface } from "@/shared/theme/glass";
import { useGlassBlurTarget } from "./GlassBlurTarget";

/**
 * A single frosted-glass surface that blurs everything underneath.
 *
 * - iOS/web: plain BlurView (works out of the box).
 * - Android 12+: uses a shared BlurTargetView so every GlassSurface blurs the
 *   same map capture target. Uses `useGlassBlurTarget()` unless `blurTargetRef`
 *   is passed directly.
 * - Android < 12: blurMethod falls back to `none`; the translucent white wash
 *   keeps it looking frosted (no border needed).
 */
type GlassSurfaceProps = ViewProps & {
  intensity?: number;
  tint?: "light" | "dark" | "default";
  blurTargetRef?: React.RefObject<React.ElementRef<typeof View> | null>;
  /**
   * Color wash drawn above the native blur layer (BlurView renders its blur
   * view before children), so the tint is actually visible instead of being
   * hidden behind the blur. A translucent value still lets the blur through.
   */
  washColor?: string;
  /** Optional style (e.g. gradient + bevel) drawn above the blur layer. */
  washStyle?: ViewProps["style"];
};

export function GlassSurface({
  children,
  style,
  intensity = 60,
  tint = "default",
  blurTargetRef,
  washColor,
  washStyle,
  ...props
}: GlassSurfaceProps) {
  const contextTarget = useGlassBlurTarget();
  const target = blurTargetRef ?? contextTarget;

  const surfaceStyle = [glassSurface(tint), ...(style ? [style] : [])];
  const wash = washColor
    ? { backgroundColor: washColor }
    : null;
  const hasOverlay = Boolean(wash || washStyle);

  // No BlurTargetView above this surface (e.g. circle-settings screen).
  // Render the wash directly instead of letting expo-blur fall back to
  // `method: none` and log a warning on every mount.
  if (!target) {
    return (
      <View style={surfaceStyle} {...props}>
        {hasOverlay ? <View style={[StyleSheet.absoluteFill, wash, washStyle]} /> : null}
        {children}
      </View>
    );
  }

  return (
    <BlurView
      intensity={intensity}
      tint={tint}
      blurMethod="dimezisBlurViewSdk31Plus"
      blurTarget={target ?? undefined}
      style={surfaceStyle}
      {...props}
    >
      {hasOverlay ? (
        <View style={[StyleSheet.absoluteFill, wash, washStyle]} />
      ) : null}
      {children}
    </BlurView>
  );
}
