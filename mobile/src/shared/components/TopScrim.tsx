import React, { useId } from "react";
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import {
  SCREEN_BACKGROUND,
  TOP_SCRIM_COLOR,
  TOP_SCRIM_HEIGHT,
} from "@/shared/theme/glass";

function useGradientId(prefix: string) {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

type TopScrimProps = {
  /** Height of the fade in points. Defaults to the history-screen height. */
  height?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * Soft top-of-screen gradient that sits above maps/content and below floating
 * header controls, keeping the status bar area legible and consistent with the
 * Location History screen.
 */
export function TopScrim({
  height = TOP_SCRIM_HEIGHT,
  style,
}: TopScrimProps) {
  const gradientId = useGradientId("topScrim");
  return (
    <View
      pointerEvents="none"
      style={[styles.scrim, { height }, style]}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={TOP_SCRIM_COLOR} stopOpacity="0.98" />
            <Stop offset="0.58" stopColor={TOP_SCRIM_COLOR} stopOpacity="0.82" />
            <Stop offset="1" stopColor={TOP_SCRIM_COLOR} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill={`url(#${gradientId})`}
        />
      </Svg>
    </View>
  );
}

/**
 * Native Stack header background: the same top wash behind the status bar,
 * fading into the standard screen background at the header's bottom edge so
 * native-header screens match the map screens.
 */
export function TopScrimHeaderBackground() {
  const gradientId = useGradientId("topScrimHeader");
  return (
    <View pointerEvents="none" style={styles.headerBackground}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={TOP_SCRIM_COLOR} stopOpacity="0.98" />
            <Stop offset="0.58" stopColor={TOP_SCRIM_COLOR} stopOpacity="0.82" />
            <Stop offset="1" stopColor={TOP_SCRIM_COLOR} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill={`url(#${gradientId})`}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  headerBackground: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SCREEN_BACKGROUND,
  },
});
