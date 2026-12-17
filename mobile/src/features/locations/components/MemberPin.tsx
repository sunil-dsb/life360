import { StyleSheet, Text, View, ViewProps } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";

import { GLASS_INK_ON_PURPLE } from "@/shared/theme/glass";
import { statusLabel } from "@/features/locations/utils/geo";

type MemberPinProps = ViewProps & {
  userId: string;
  lat: number;
  lng: number;
  initials: string;
  displayName: string;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string;
  status?: "at_place" | "moving" | "idle" | "offline";
  isSelected?: boolean;
  /**
   * Screen-space displacement (dp) from the member's true coordinate,
   * applied when colliding pins fan apart. Passed straight to the native
   * Marker offset: both platforms treat the JS offset in dp (Android's
   * MLRNMarkerView multiplies by display density internally), matching
   * MapRef.project() units.
   */
  offsetDp?: { x: number; y: number };
  onPress?: () => void;
};

/** Deep purple used for the member pin disc, sampled from the reference. */
const PIN_PURPLE = "#240047";

/**
 * Pin geometry in dp. Exported so the callout can attach itself to the exact
 * same disc without duplicating magic numbers.
 */
export const PIN_OUTER = 68;
export const PIN_RING = 3;
export const PIN_INNER = PIN_OUTER - PIN_RING * 2;
/**
 * The reference pin is a squircle, not a circle: its corner radius is ~40% of
 * the width (measured 74px on a 190px face, 82px on the 208px ring), which
 * leaves a flat top/bottom edge and fuller shoulders.
 */
const PIN_CORNER_RATIO = 0.4;
export const PIN_RING_RADIUS = PIN_OUTER * PIN_CORNER_RATIO;
export const PIN_DISC_RADIUS = PIN_RING_RADIUS - PIN_RING;
/** Tail triangle height; its base sits at the bottom of the purple disc. */
export const PIN_TAIL_HEIGHT = 10;
/** Bottom of the purple face , where the tail's wide base starts. */
export const PIN_DISC_BOTTOM = PIN_OUTER - PIN_RING;
export const PIN_HEIGHT = PIN_DISC_BOTTOM + PIN_TAIL_HEIGHT;
export const PIN_WIDTH = PIN_OUTER;
/** Distance from the pin tip (the anchor point) up to the disc centre. */
export const PIN_DISC_CENTER_Y = PIN_HEIGHT - PIN_OUTER / 2;

/**
 * SafeCordon member pin: deep purple disc, thick white ring, short white
 * tapered tail and a large white initial. Built from plain Views so it needs
 * no native SVG module (the current dev build does not include one).
 */
export function MemberPin({
  userId,
  lat,
  lng,
  initials,
  displayName,
  status,
  offsetDp,
  onPress,
}: MemberPinProps) {
  // Always pass an explicit offset (even [0, 0]) so a pin returning to
  // its true spot reliably clears a previous fan offset on the native side.
  const nativeOffset: [number, number] = [offsetDp?.x ?? 0, offsetDp?.y ?? 0];
  return (
    <Marker
      id={userId}
      lngLat={[lng, lat]}
      anchor="bottom"
      offset={nativeOffset}
      onPress={() => onPress?.()}
    >
      <View
        style={styles.marker}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${displayName ?? userId}${status ? `, ${statusLabel(status)}` : ""}`}
      >
        <View style={styles.ring}>
          <View style={styles.disc}>
            <Text style={styles.initials} allowFontScaling={false}>
              {initials}
            </Text>
          </View>
        </View>
        {/* Tail after the ring so it paints on top of it. The marker's single
            drop shadow is cast from the combined silhouette, not the ring. */}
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
    // One shadow for the whole silhouette (disc + tail), instead of an
    // elevation shadow on the ring that gets painted over the tail.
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
    backgroundColor: PIN_PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
  initials: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 24,
    fontWeight: "800",
    lineHeight: 27,
    textAlign: "center",
    includeFontPadding: false,
  },
});

MemberPin.displayName = "MemberPin";
