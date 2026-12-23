import Ionicons from "@expo/vector-icons/Ionicons";
import { GeoJSONSource, Layer, Marker } from "@maplibre/maplibre-react-native";
import React, { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";

import {
  EVENT_MIDPOINT_PILL_MIN_METERS,
  type EventFocusTheme,
  type EventTrailData,
} from "@/features/locations/utils/notificationEventFocus";

const TRAIL_SOURCE_ID = "notification-event-trail";
const CROSSING_SOURCE_ID = "notification-place-crossing";

type NotificationEventMapOverlayProps = {
  /** Monotonic focus session id so re-opening an alert replays the drop spring. */
  focusKey: number;
  theme: EventFocusTheme;
  eventLat: number | null;
  eventLng: number | null;
  /** Exact fence-crossing coordinate rendered as a crisp dot on place alerts. */
  crossingPoint?: { lat: number; lng: number } | null;
  trail: EventTrailData | null;
  /** True when the alert is rendered as a highlighted PlaceMarker instead of a point pin. */
  hidePointPin?: boolean;
  onPinPress?: () => void;
};

/**
 * Renders the notification alert spot directly on the map:
 * - Conditional dashed trail from the trigger spot to the member's live pin
 * - Midpoint distance pill ("Moved 1.8 km")
 * - Distinct non-avatar event pin (pulsing SOS diamond, resolved shield, or battery pill)
 * - Exact fence-crossing dot on saved place alerts (when event_lat/event_lng exist)
 */
export function NotificationEventMapOverlay({
  focusKey,
  theme,
  eventLat,
  eventLng,
  crossingPoint = null,
  trail,
  hidePointPin = false,
  onPinPress,
}: NotificationEventMapOverlayProps) {
  const [dropAnim] = useState(() => new Animated.Value(0));
  const [pulseAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    dropAnim.setValue(0);
    Animated.spring(dropAnim, {
      toValue: 1,
      friction: 6,
      tension: 120,
      useNativeDriver: true,
    }).start();
  }, [dropAnim, focusKey]);

  useEffect(() => {
    if (!theme.isPulsing) {
      pulseAnim.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim, theme.isPulsing, focusKey]);

  const pinTranslateY = dropAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, 0],
  });
  const pinScale = dropAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.72, 1],
  });
  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 1.95],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 0.55, 0],
  });
  const pulse2Scale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 1.45],
  });
  const pulse2Opacity = pulseAnim.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0, 0.42, 0],
  });

  const hasPoint = eventLat != null && eventLng != null;
  const isBattery = theme.variant === "lowBattery";
  const crossingGeoJson: GeoJSON.FeatureCollection<GeoJSON.Point> | null =
    crossingPoint
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Point",
                coordinates: [crossingPoint.lng, crossingPoint.lat],
              },
            },
          ],
        }
      : null;

  return (
    <>
      {crossingGeoJson && (
        <GeoJSONSource id={CROSSING_SOURCE_ID} data={crossingGeoJson}>
          <Layer
            type="circle"
            id={`${CROSSING_SOURCE_ID}-halo`}
            source={CROSSING_SOURCE_ID}
            paint={{
              "circle-radius": 13,
              "circle-color": theme.color,
              "circle-opacity": 0.24,
            }}
          />
          <Layer
            type="circle"
            id={`${CROSSING_SOURCE_ID}-dot`}
            source={CROSSING_SOURCE_ID}
            paint={{
              "circle-radius": 6,
              "circle-color": theme.color,
              "circle-stroke-width": 2.5,
              "circle-stroke-color": "#FFFFFF",
            }}
          />
        </GeoJSONSource>
      )}

      {trail && (
        <>
          <GeoJSONSource id={TRAIL_SOURCE_ID} data={trail.line}>
            <Layer
              type="line"
              id={`${TRAIL_SOURCE_ID}-casing`}
              source={TRAIL_SOURCE_ID}
              layout={{
                "line-cap": "round",
                "line-join": "round",
              }}
              paint={{
                "line-color": "rgba(255, 255, 255, 0.92)",
                "line-width": 5.5,
                "line-opacity": 0.9,
              }}
            />
            <Layer
              type="line"
              id={`${TRAIL_SOURCE_ID}-dash`}
              source={TRAIL_SOURCE_ID}
              layout={{
                "line-cap": "round",
                "line-join": "round",
              }}
              paint={{
                "line-color": theme.color,
                "line-width": 3,
                "line-opacity": 0.95,
                "line-dasharray": [2.2, 1.8],
              }}
            />
          </GeoJSONSource>

          {trail.distanceMeters >= EVENT_MIDPOINT_PILL_MIN_METERS && (
            <Marker
              id="notification-event-midpoint"
              lngLat={trail.midpoint}
              anchor="center"
              style={{ zIndex: 38 }}
            >
              <View
                style={[
                  styles.distancePill,
                  { borderColor: theme.color },
                ]}
                pointerEvents="none"
              >
                <Text
                  style={[styles.distanceText, { color: theme.dark }]}
                  allowFontScaling={false}
                  numberOfLines={1}
                >
                  {trail.distanceLabel}
                </Text>
              </View>
            </Marker>
          )}
        </>
      )}

      {hasPoint && !hidePointPin && (
        <Marker
          id="notification-event-pin"
          lngLat={[eventLng, eventLat]}
          anchor="bottom"
          style={{ zIndex: 45 }}
          onPress={(event) => {
            event.stopPropagation?.();
            onPinPress?.();
          }}
        >
          <View style={isBattery ? styles.batteryMarkerWrap : styles.beaconMarkerWrap}>
            {theme.isPulsing && (
              <View style={styles.pulseHost} pointerEvents="none">
                <Animated.View
                  style={[
                    styles.pulseRing,
                    {
                      borderColor: theme.color,
                      backgroundColor: theme.halo,
                      transform: [{ scale: pulseScale }],
                      opacity: pulseOpacity,
                    },
                  ]}
                />
                <Animated.View
                  style={[
                    styles.pulseRing,
                    {
                      borderColor: theme.color,
                      backgroundColor: theme.halo,
                      transform: [{ scale: pulse2Scale }],
                      opacity: pulse2Opacity,
                    },
                  ]}
                />
              </View>
            )}

            <Animated.View
              style={{
                alignItems: "center",
                transform: [{ translateY: pinTranslateY }, { scale: pinScale }],
              }}
            >
              {isBattery ? (
                <View style={styles.batteryPinColumn}>
                  <View style={styles.batteryPinRow}>
                    <View
                      style={[
                        styles.batteryBody,
                        {
                          borderColor: theme.color,
                          backgroundColor: "#FFFFFF",
                        },
                      ]}
                    >
                      <View style={[styles.batteryIconPill, { backgroundColor: theme.softBg }]}>
                        <Ionicons name={theme.icon} size={15} color={theme.color} />
                      </View>
                      <Text
                        style={[styles.batteryPinText, { color: theme.dark }]}
                        allowFontScaling={false}
                      >
                        {theme.pinLabel ?? "Low"}
                      </Text>
                    </View>
                    <View style={[styles.batteryCap, { backgroundColor: theme.color }]} />
                  </View>
                  <View style={[styles.pinTip, { borderTopColor: theme.color }]} />
                </View>
              ) : (
                <View style={styles.beaconPinWrap}>
                  <View
                    style={[
                      styles.diamondOuter,
                      {
                        backgroundColor: theme.color,
                        shadowColor: theme.dark,
                      },
                    ]}
                  >
                    <View style={styles.diamondInner}>
                      <Ionicons name={theme.icon} size={20} color="#FFFFFF" />
                    </View>
                  </View>
                  <View style={[styles.pinTipBeacon, { borderTopColor: theme.color }]} />
                </View>
              )}
            </Animated.View>
          </View>
        </Marker>
      )}
    </>
  );
}

NotificationEventMapOverlay.displayName = "NotificationEventMapOverlay";

const styles = StyleSheet.create({
  distancePill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    borderWidth: 1,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 3,
  },
  distanceText: {
    fontSize: 10,
    fontWeight: "700",
    lineHeight: 12,
    includeFontPadding: false,
  },
  beaconMarkerWrap: {
    width: 96,
    height: 96,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  batteryMarkerWrap: {
    width: 96,
    height: 62,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  pulseHost: {
    position: "absolute",
    bottom: -14,
    width: 68,
    height: 68,
    alignItems: "center",
    justifyContent: "center",
  },
  pulseRing: {
    position: "absolute",
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
  },
  beaconPinWrap: {
    alignItems: "center",
  },
  diamondOuter: {
    width: 44,
    height: 44,
    borderRadius: 13,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    transform: [{ rotate: "45deg" }],
    alignItems: "center",
    justifyContent: "center",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  diamondInner: {
    transform: [{ rotate: "-45deg" }],
    alignItems: "center",
    justifyContent: "center",
  },
  batteryPinColumn: {
    alignItems: "center",
  },
  batteryPinRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  batteryBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 2.5,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 7,
  },
  batteryIconPill: {
    width: 22,
    height: 22,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  batteryPinText: {
    fontSize: 13,
    fontWeight: "800",
    paddingRight: 2,
  },
  batteryCap: {
    width: 4,
    height: 14,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    marginLeft: 1,
  },
  pinTip: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 9,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
  },
  pinTipBeacon: {
    width: 0,
    height: 0,
    marginTop: 5,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 9,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
  },
});
