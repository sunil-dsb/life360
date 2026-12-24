import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { GeoJSONSource, Layer, Marker } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { circlePolygon, iconForKind, placeKindFromName } from "@/features/locations/utils/geo";
import { MAP_LAYER_SETTLE_OFFSET } from "@/features/locations/utils/mapLayerMotion";
import { GLASS_PURPLE } from "@/shared/theme/glass";

export type MapPlace = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
};

type PlaceCirclesProps = {
  places: MapPlace[];
  selectedPlaceId?: string | null;
  /** Optional unique accent color (e.g. lime/sky when inspecting a place alert). */
  accentColor?: string | null;
  /** Render the geofence outline as a dashed highlight ring. */
  dashed?: boolean;
};

/**
 * Selected-place geofence circle.
 *
 * MapLibre freezes a source's `id` for its lifetime and throws
 * "`id` cannot be changed" if the prop changes on a mounted source. Keep one
 * stable source id and only swap its polygon data when the selected place
 * changes, so selecting another place never remounts the source with a new id.
 */
const PLACE_CIRCLE_SOURCE_ID = "selected-place-circle";

export function PlaceCircles({
  places,
  selectedPlaceId = null,
  accentColor = null,
  dashed = false,
}: PlaceCirclesProps) {
  const selectedPlace = selectedPlaceId
    ? places.find((place) => place.id === selectedPlaceId)
    : null;
  if (!selectedPlace) return null;
  const strokeColor = accentColor || GLASS_PURPLE;

  return (
    <GeoJSONSource
      id={PLACE_CIRCLE_SOURCE_ID}
      data={circlePolygon(
        selectedPlace.lat,
        selectedPlace.lng,
        selectedPlace.radiusMeters
      )}
    >
      <Layer
        type="fill"
        id={`${PLACE_CIRCLE_SOURCE_ID}-fill`}
        source={PLACE_CIRCLE_SOURCE_ID}
        paint={{
          "fill-color": strokeColor,
          "fill-opacity": dashed ? 0.2 : 0.18,
        }}
      />
      {dashed ? (
        <Layer
          key="dashed"
          type="line"
          id={`${PLACE_CIRCLE_SOURCE_ID}-line-dashed`}
          source={PLACE_CIRCLE_SOURCE_ID}
          paint={{
            "line-color": strokeColor,
            "line-width": 3.2,
            "line-opacity": 0.95,
            "line-dasharray": [2.2, 1.6],
          }}
        />
      ) : (
        <Layer
          key="solid"
          type="line"
          id={`${PLACE_CIRCLE_SOURCE_ID}-line`}
          source={PLACE_CIRCLE_SOURCE_ID}
          paint={{
            "line-color": strokeColor,
            "line-width": 2,
            "line-opacity": 0.7,
          }}
        />
      )}
    </GeoJSONSource>
  );
}

type PlaceMarkersProps = {
  places: MapPlace[];
  selectedPlaceId?: string | null;
  accentColor?: string | null;
  accentSoftBg?: string | null;
  iconOverride?: keyof typeof Ionicons.glyphMap | null;
  selectedLabelPrefix?: string | null;
  /** 0..1 layer visibility; lets filtered place pins fade instead of unmounting. */
  visibility?: SharedValue<number>;
  /** False while the layer is hidden or exiting so pins cannot capture touches. */
  interactive?: boolean;
  onPlacePress?: (place: MapPlace) => void;
};

type PlaceMarkerItemProps = {
  place: MapPlace;
  selectedPlaceId: string | null;
  accentColor: string | null;
  accentSoftBg: string | null;
  iconOverride: keyof typeof Ionicons.glyphMap | null;
  selectedLabelPrefix: string | null;
  visibility?: SharedValue<number>;
  interactive: boolean;
  onPlacePress?: (place: MapPlace) => void;
};

function PlaceMarkerItem({
  place,
  selectedPlaceId,
  accentColor,
  accentSoftBg,
  iconOverride,
  selectedLabelPrefix,
  visibility,
  interactive,
  onPlacePress,
}: PlaceMarkerItemProps) {
  const visibilityStyle = useAnimatedStyle(() => {
    const progress = visibility ? visibility.value : 1;
    return {
      opacity: progress,
      transform: [
        { translateY: (1 - progress) * MAP_LAYER_SETTLE_OFFSET },
      ],
    };
  });

  const isSelected = selectedPlaceId === place.id;
  const defaultIcon = iconForKind(placeKindFromName(place.name)) as keyof typeof Ionicons.glyphMap;
  const iconName = isSelected && iconOverride ? iconOverride : defaultIcon;
  const pinColor = isSelected && accentColor ? accentColor : GLASS_PURPLE;
  const pinBg = isSelected && accentSoftBg ? accentSoftBg : "#FFFFFF";
  const labelText =
    isSelected && selectedLabelPrefix
      ? `${selectedLabelPrefix} · ${place.name}`
      : place.name;

  return (
    <Marker
      id={`place-${place.id}`}
      lngLat={[place.lng, place.lat]}
      anchor="bottom"
      style={isSelected && accentColor ? { zIndex: 42 } : undefined}
      pointerEvents={interactive ? "auto" : "none"}
      onPress={
        interactive && onPlacePress
          ? (event) => {
              event.stopPropagation?.();
              onPlacePress(place);
            }
          : undefined
      }
    >
      <Animated.View
        style={[styles.markerWrap, visibilityStyle]}
        pointerEvents={interactive ? "auto" : "none"}
        accessible={interactive}
        accessibilityRole={interactive ? "button" : undefined}
        accessibilityLabel={interactive ? place.name : undefined}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
      >
        {isSelected && (
          <View
            style={[
              styles.placeLabel,
              accentColor ? styles.placeLabelAccent : null,
            ]}
            pointerEvents="none"
          >
            {accentColor ? (
              <View
                style={[
                  styles.placeLabelDot,
                  { backgroundColor: accentColor },
                ]}
              />
            ) : null}
            <Text
              style={[
                styles.placeLabelText,
                accentColor ? { color: "#1B112B" } : null,
              ]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {labelText}
            </Text>
          </View>
        )}
        <View
          style={[
            styles.placePin,
            isSelected && styles.placePinSelected,
            isSelected && { borderColor: pinColor, backgroundColor: pinBg },
          ]}
        >
          <Ionicons
            name={iconName}
            size={isSelected ? 21 : 17}
            color={pinColor}
          />
        </View>
      </Animated.View>
    </Marker>
  );
}

/** Place icon pins. The selected place renders last with a name pill above it. */
export function PlaceMarkers({
  places,
  selectedPlaceId = null,
  accentColor = null,
  accentSoftBg = null,
  iconOverride = null,
  selectedLabelPrefix = null,
  visibility,
  interactive = true,
  onPlacePress,
}: PlaceMarkersProps) {
  const orderedPlaces = [
    ...places.filter((place) => place.id !== selectedPlaceId),
    ...places.filter((place) => place.id === selectedPlaceId),
  ];

  return (
    <>
      {orderedPlaces.map((place) => (
        <PlaceMarkerItem
          key={`place-${place.id}`}
          place={place}
          selectedPlaceId={selectedPlaceId}
          accentColor={accentColor}
          accentSoftBg={accentSoftBg}
          iconOverride={iconOverride}
          selectedLabelPrefix={selectedLabelPrefix}
          visibility={visibility}
          interactive={interactive}
          onPlacePress={onPlacePress}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  markerWrap: {
    alignItems: "center",
  },
  placeLabel: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 4,
    maxWidth: 168,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.14)",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 3,
  },
  placeLabelAccent: {
    borderColor: "rgba(36, 0, 71, 0.16)",
  },
  placeLabelDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  placeLabelText: {
    color: "#1B112B",
    fontSize: 10.5,
    fontWeight: "700",
    lineHeight: 13,
    includeFontPadding: false,
  },
  placePin: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#FFFFFF",
    borderWidth: 2.5,
    borderColor: GLASS_PURPLE,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
  },
  placePinSelected: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2.5,
    shadowOpacity: 0.26,
    elevation: 7,
  },
});
