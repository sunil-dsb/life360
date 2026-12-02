import { StyleSheet, Text, View, ViewProps } from "react-native";
import { MapRef, type PixelPoint } from "@maplibre/maplibre-react-native";
import React, { useCallback, useEffect, useState } from "react";

import { glassSurface, GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { formatHereFor } from "@/features/locations/utils/geo";
import { getDeviceHistory } from "@/features/locations/services/locations";

type MemberBubbleProps = ViewProps & {
  mapRef: React.RefObject<MapRef | null> | null;
  lng: number;
  lat: number;
  deviceId: string;
  initials: string;
  displayName: string;
  batteryLevel: number | null;
  isCharging: boolean;
  lastSeenAt: string | null;
  radiusMeters?: number;
  onPress?: () => void;
};

/**
 * Renders a Life360-style member marker: purple avatar pin, translucent
 * location circle underneath, and a glass "Here for X d, Y hrs" bubble
 * positioned on screen via mapRef.project().
 */
export function MemberBubble({
  mapRef,
  lng,
  lat,
  deviceId,
  initials,
  displayName,
  batteryLevel,
  isCharging,
  lastSeenAt,
  radiusMeters = 250,
  onPress,
}: MemberBubbleProps) {
  const [pixel, setPixel] = useState<{ x: number; y: number } | null>(null);
  const [hereFor, setHereFor] = useState<string | null>(null);

  // Project map coordinates to screen pixels whenever the map ref is available.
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
  }, [projectPosition]);

  // Compute "Here for" duration from recent history near current position.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const history = (await getDeviceHistory(deviceId, 24)) as {
          lat: number;
          lng: number;
          recordedAt: string;
        }[];
        if (!history || history.length === 0) {
          setHereFor(null);
          return;
        }
        const sorted = [...history].sort(
          (a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime(),
        );
        let minutes = 0;
        for (const p of sorted) {
          const d = Math.hypot(
            (p.lat - lat) * 111_000,
            (p.lng - lng) * 111_000 * Math.cos((lat * Math.PI) / 180),
          );
          if (d <= radiusMeters) minutes += 5;
          else break;
        }
        if (!cancelled) setHereFor(minutes > 0 ? formatHereFor(minutes) : null);
      } catch {
        setHereFor(null);
      }
      return () => {
        cancelled = true;
      };
    })();
  }, [deviceId, lat, lng, radiusMeters]);

  const bubbleVisible = pixel != null && hereFor != null;

  return (
    <>
      {/* Glass "Here for…" bubble floating above the map near the marker */}
      {bubbleVisible && pixel && (
        <View
          style={[
            styles.bubbleContainer,
            {
              left: pixel.x - 90,
              top: pixel.y - 56,
            },
          ]}
        >
          <View style={glassSurface("light")}>
            <View style={styles.bubbleContent}>
              <Text style={styles.bubbleLabel}>Here for</Text>
              <Text style={styles.bubbleValue}>{hereFor}</Text>
            </View>
          </View>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  bubbleContainer: {
    position: "absolute",
    width: 180,
    pointerEvents: "none",
  },
  bubbleContent: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  bubbleLabel: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    fontWeight: "600",
  },
  bubbleValue: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK,
  },
});
