import { StyleSheet, Text, View, ViewProps } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";

import { GLASS_INK_ON_PURPLE } from "@/shared/theme/glass";

type MemberPinProps = ViewProps & {
  deviceId: string;
  lat: number;
  lng: number;
  initials: string;
  displayName: string;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  status?: "at_place" | "moving" | "idle" | "offline";
  isSelected?: boolean;
  onPress?: () => void;
};

/** Deep purple used for the member pin disc, matching the reference. */
const PIN_PURPLE = "#2E0B4F";

function statusColor(status: string | undefined): string {
  switch (status) {
    case "offline": return "#9CA3AF";
    case "idle": return "#F59E0B";
    case "moving":
    case "at_place":
    default: return "#10B981";
  }
}

export function MemberPin({
  deviceId,
  lat,
  lng,
  initials,
  displayName,
  batteryLevel,
  isCharging,
  lastSeenAt,
  status,
  isSelected = false,
  onPress,
}: MemberPinProps) {
  const size = isSelected ? 70 : 56;

  return (
    <Marker
      id={deviceId}
      lngLat={[lng, lat]}
      anchor="bottom"
      onPress={() => onPress?.()}
    >
      <View
        style={[
          styles.markerWrap,
          { width: size + 30, height: size + 20, transform: isSelected ? [{ scale: 1.06 }] : [] },
        ]}
      >
        <View
          style={[
            styles.discBase,
            isSelected && styles.discSelected,
            { width: size, height: size, borderRadius: size / 2, backgroundColor: PIN_PURPLE },
          ]}
        >
          <Text style={[styles.initials, { fontSize: isSelected ? 24 : 18 }]}>
            {initials}
          </Text>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: statusColor(status) },
            ]}
          />
        </View>
        <View style={[styles.tail, { top: size - 10 }]} />
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  markerWrap: {
    alignItems: "center",
    justifyContent: "flex-start",
  },
  discBase: {
    borderWidth: 4,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
  },
  discSelected: {
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 18,
    elevation: 14,
  },
  initials: {
    color: GLASS_INK_ON_PURPLE,
    fontWeight: "800",
    backgroundColor: "transparent",
  },
  statusDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    borderColor: "#FFFFFF",
  },
  tail: {
    position: "absolute",
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#FFFFFF",
    alignSelf: "center",
  },
});

MemberPin.displayName = "MemberPin";
