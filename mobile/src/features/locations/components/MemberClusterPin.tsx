import { StyleSheet, Text, View } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";

import { GLASS_INK_ON_PURPLE } from "@/shared/theme/glass";
import {
  PIN_DISC_RADIUS,
  PIN_HEIGHT,
  PIN_INNER,
  PIN_OUTER,
  PIN_RING_RADIUS,
  PIN_TAIL_HEIGHT,
  PIN_WIDTH,
} from "./MemberPin";

type MemberClusterPinProps = {
  /** Unique marker id (cluster id from the pin layout). */
  id: string;
  lat: number;
  lng: number;
  count: number;
  onPress?: () => void;
};

/**
 * Cluster pin shown when 5+ members are at (nearly) the same spot and
 * fanning them out would cover the map. Same squircle + tail language as
 * MemberPin, with the member count as the face; tapping opens a picker
 * sheet listing each member.
 */
export function MemberClusterPin({ id, lat, lng, count, onPress }: MemberClusterPinProps) {
  return (
    <Marker id={id} lngLat={[lng, lat]} anchor="bottom" onPress={() => onPress?.()}>
      <View
        style={styles.marker}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${count} members here`}
      >
        <View style={styles.ring}>
          <View style={styles.disc}>
            <Text style={styles.count} allowFontScaling={false}>
              {count}
            </Text>
            <Text style={styles.caption} allowFontScaling={false}>
              here
            </Text>
          </View>
        </View>
        <View style={styles.tail} />
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: PIN_WIDTH,
    height: PIN_HEIGHT,
    alignItems: "center",
    filter: [
      {
        dropShadow: {
          offsetX: 0,
          offsetY: 3,
          standardDeviation: 4,
          color: "rgba(0,0,0,0.28)",
        },
      },
    ],
  },
  tail: {
    position: "absolute",
    bottom: 0,
    left: (PIN_OUTER - 24) / 2,
    width: 0,
    height: 0,
    borderLeftWidth: 12,
    borderRightWidth: 12,
    borderTopWidth: PIN_TAIL_HEIGHT,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#FFFFFF",
  },
  ring: {
    width: PIN_OUTER,
    height: PIN_OUTER,
    borderRadius: PIN_RING_RADIUS,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: PIN_INNER,
    height: PIN_INNER,
    borderRadius: PIN_DISC_RADIUS,
    backgroundColor: "#240047",
    alignItems: "center",
    justifyContent: "center",
  },
  count: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 26,
    fontWeight: "800",
    lineHeight: 28,
    textAlign: "center",
    includeFontPadding: false,
  },
  caption: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 13,
    textAlign: "center",
    includeFontPadding: false,
    opacity: 0.85,
  },
});

MemberClusterPin.displayName = "MemberClusterPin";
