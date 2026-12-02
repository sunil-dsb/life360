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
};

export function GlassSurface({
  children,
  style,
  intensity = 60,
  tint = "default",
  blurTargetRef,
  washColor,
  ...props
}: GlassSurfaceProps) {
  const contextTarget = useGlassBlurTarget();
  const target = blurTargetRef ?? contextTarget;

  return (
    <BlurView
      intensity={intensity}
      tint={tint}
      blurMethod="dimezisBlurViewSdk31Plus"
      blurTarget={target ?? undefined}
      style={[glassSurface(tint), ...(style ? [style] : [])]}
      {...props}
    >
      {washColor ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: washColor }]} />
      ) : null}
      {children}
    </BlurView>
  );
}
