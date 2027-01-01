import React from "react";
import { StyleSheet, View } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { MAP_LAYER_SETTLE_OFFSET } from "@/features/locations/utils/mapLayerMotion";

type MyLocationMarkerProps = {
  lng: number;
  lat: number;
  dimmed?: boolean;
  interactive?: boolean;
  visibility?: SharedValue<number>;
};

/** Blue "my location" dot, faded with the people annotation layer. */
export function MyLocationMarker({
  lng,
  lat,
  dimmed = false,
  interactive = true,
  visibility,
}: MyLocationMarkerProps) {
  const visibilityStyle = useAnimatedStyle(() => {
    const progress = visibility ? visibility.value : 1;
    return {
      opacity: progress * (dimmed ? 0.42 : 1),
      transform: [
        { translateY: (1 - progress) * MAP_LAYER_SETTLE_OFFSET },
      ],
    };
  });

  return (
    <Marker
      id="me"
      lngLat={[lng, lat]}
      anchor="center"
      pointerEvents={interactive ? "auto" : "none"}
    >
      <Animated.View
        style={[styles.marker, visibilityStyle]}
        pointerEvents={interactive ? "auto" : "none"}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
      >
        <View style={styles.dot} />
      </Animated.View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  marker: {
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#007AFF",
    borderWidth: 2,
    borderColor: "#fff",
  },
});
