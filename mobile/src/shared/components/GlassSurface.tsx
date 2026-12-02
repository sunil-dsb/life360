import { ViewProps, View, useWindowDimensions } from "react-native";
import { BlurView } from "expo-blur";
import React from "react";

import { glassSurface } from "@/shared/theme/glass";

/**
 * A single frosted-glass surface that blurs everything underneath.
 *
 * - iOS/web: plain BlurView (works out of the box).
 * - Android 12+: uses a BlurTargetView under the whole stack so every GlassSurface
 *   can share one capture target. Pass `blurTargetRef` from a BlurTargetView placed
 *   above the map.
 * - Android < 12: blurMethod falls back to `none`; the translucent white overlay +
 *   border keep it looking frosted.
 */
type GlassSurfaceProps = ViewProps & {
  intensity?: number;
  tint?: "light" | "dark" | "default";
  blurTargetRef?: React.RefObject<React.ElementRef<typeof View> | null>;
};

export function GlassSurface({
  children,
  style,
  intensity = 100,
  tint = "light",
  blurTargetRef,
  ...props
}: GlassSurfaceProps) {
  const { width, height } = useWindowDimensions();
  const androidBlurMethod = "dimezisBlurViewSdk31Plus";

  return (
    <BlurView
      intensity={intensity}
      tint={tint}
      blurMethod={androidBlurMethod}
      blurTarget={blurTargetRef ?? undefined}
      style={[
        glassSurface(tint),
        { width, height, ...style },
      ]}
      {...props}
    >
      {children}
    </BlurView>
  );
}
