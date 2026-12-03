import { StyleSheet, View, ViewProps } from "react-native";
import React from "react";

import { glassCard } from "@/shared/theme/glass";

/**
 * A plain, non-blurred card surface.
 *
 * Use this anywhere there is no map/content behind to blur (onboarding,
 * Circle Settings, Places, permission cards). GlassSurface / BlurView is
 * reserved for overlays that float on top of the map.
 */
type SolidSurfaceProps = ViewProps & {
  children: React.ReactNode;
  washColor?: string;
  style?: ViewProps["style"];
};

export function SolidSurface({ children, washColor, style, ...props }: SolidSurfaceProps) {
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: washColor ?? undefined },
        ...(style ? [style] : []),
      ]}
      {...props}
    >
      {children}
    </View>
  );
}

SolidSurface.displayName = "SolidSurface";

const styles = StyleSheet.create({
  card: {
    ...glassCard(),
    overflow: "hidden",
  },
});
