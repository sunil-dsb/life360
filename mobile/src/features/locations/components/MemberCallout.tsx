import { StyleSheet, Text, View, ViewProps, TouchableOpacity, useWindowDimensions } from "react-native";
import { MapRef, type PixelPoint } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useState } from "react";

import {
  GLASS_INK,
  GLASS_INK_MUTED,
} from "@/shared/theme/glass";
import { formatDuration, sinceLabel, statusLabel } from "@/features/locations/utils/geo";
import type { DevicePresence } from "@/features/locations/types";

type MemberCalloutProps = ViewProps & {
  mapRef: React.RefObject<MapRef | null> | null;
  lng: number;
  lat: number;
  cameraKey: number;
  presence: DevicePresence | null;
  address: string | null;
  onPress?: () => void;
};

/** Offset between the pin tip and the callout bottom edge. */
const PIN_GAP = 10;
/** Height of the pin marker (disc + tail) for non-selected size 56. */
const PIN_HEIGHT = 72;

/**
 * Rich Life360-style callout: place icon + "Here for" dwell, place/address,
 * since time, battery, and charging state. Positioned above the pin via
 * mapRef.project() and re-projected as the camera moves.
 */
export function MemberCallout({
  mapRef,
  lng,
  lat,
  cameraKey,
  presence,
  address,
  onPress,
}: MemberCalloutProps) {
  const { width: screenWidth } = useWindowDimensions();
  const [pixel, setPixel] = useState<{ x: number; y: number } | null>(null);

  const projectPosition = useCallback(async () => {
    const current = mapRef?.current ?? null;
    if (!current) return;
    try {
      const p: PixelPoint = await current.project([lng, lat]);
      setPixel({ x: p[0], y: p[1] });
    } catch {
      // projection not ready yet
    }
  }, [mapRef, lng, lat]);

  useEffect(() => {
    void projectPosition();
  }, [projectPosition, cameraKey]);

  // Only show when the member has a meaningful presence to report.
  const show = presence != null && pixel != null && !presence.isStale;

  const place = presence?.place;
  const duration = presence?.durationMinutes ?? 0;
  const since = presence?.since;
  const status = presence?.status;
  const battery = presence?.batteryLevel;
  const isCharging = presence?.isCharging;

  // Content lines
  const topLabel = place
    ? `Here for`
    : statusLabel(status ?? "—");
  const topValue = place ? formatDuration(duration) : statusLabel(status ?? "—");
  const middleLine = address || place?.name || "Location unavailable";
  const bottomLeft = since ? `Since ${sinceLabel(since)}` : "";
  const bottomRight =
    battery != null ? `${Math.round(battery)}%${isCharging ? " · Charging" : ""}` : "";

  const cardWidth = 230;
  const cardHeight = 144;

  // Place the callout above the pin, horizontally centered on the member.
  const left = pixel
    ? Math.max(8, Math.min(pixel.x - cardWidth / 2, screenWidth - cardWidth - 8))
    : 8;
  const top = pixel
    ? Math.max(8, pixel.y - PIN_HEIGHT - PIN_GAP - cardHeight)
    : 8;

  return (
    <>
      {show && (
        <View
          style={[
            styles.container,
            { left, top, width: cardWidth },
            { opacity: presence?.isStale ? 0.5 : 1 },
          ]}
        >
          <View
            style={[
              styles.card,
              {
                opacity: presence?.isStale ? 0.5 : 1,
              },
            ]}
          >
            <View style={styles.pointer}>
              <View style={styles.pointerTriangle} />
            </View>
            <TouchableOpacity style={styles.content} onPress={onPress} activeOpacity={0.8}>
              {/* Top row: place icon + "Here for" + duration */}
              <View style={styles.topRow}>
                <View style={[styles.iconTile, { backgroundColor: iconBg(place?.kind) }]}>
                  <Ionicons
                    name={(place?.icon ?? "location-outline") as any}
                    size={18}
                    color="#FFFFFF"
                  />
                </View>
                <View style={styles.topText}>
                  <Text style={styles.topLabel}>{topLabel}</Text>
                  <Text style={styles.topValue}>{topValue}</Text>
                </View>
              </View>

              <View style={styles.divider} />

              {/* Middle: place / address */}
              <View style={styles.middleRow}>
                <Text style={styles.middleText}>{middleLine}</Text>
              </View>

              {/* Bottom: since + battery */}
              <View style={styles.bottomRow}>
                {bottomLeft ? (
                  <Text style={styles.bottomText}>{bottomLeft}</Text>
                ) : null}
                {bottomRight ? (
                  <Text style={styles.bottomText}>{bottomRight}</Text>
                ) : null}
              </View>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </>
  );
}

function iconBg(kind: string | undefined): string {
  switch (kind) {
    case "home": return "#10B981";
    case "work": return "#3B82F6";
    case "school": return "#8B5CF6";
    case "fitness": return "#EF4444";
    case "shop": return "#F59E0B";
    default: return "#6B7280";
  }
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    alignItems: "center",
  },
  card: {
    width: 230,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 12,
    gap: 8,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 16,
  },
  pointer: {
    position: "absolute",
    bottom: -10,
    left: 0,
    width: 230,
    alignItems: "center",
  },
  pointerTriangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderTopWidth: 12,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#FFFFFF",
  },
  content: {
    padding: 2,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconTile: {
    width: 30,
    height: 30,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  topText: {
    flex: 1,
  },
  topLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  topValue: {
    fontSize: 15,
    fontWeight: "800",
    color: GLASS_INK,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0,0,0,0.08)",
    marginVertical: 2,
  },
  middleRow: {
    paddingHorizontal: 2,
  },
  middleText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    flex: 1,
  },
  bottomRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  bottomText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
});

MemberCallout.displayName = "MemberCallout";
