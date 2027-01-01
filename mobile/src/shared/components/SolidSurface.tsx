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
  /** Remove elevation/shadow so the card reads off a dimmer background. */
  shadowless?: boolean;
};

export function SolidSurface({
  children,
  washColor,
  style,
  shadowless,
  ...props
}: SolidSurfaceProps) {
  return (
    <View
      style={[
        shadowless ? styles.cardShadowless : styles.card,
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
  cardShadowless: {
    ...glassCard(),
    overflow: "hidden",
    elevation: 0,
    shadowColor: "transparent",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
  },
});
