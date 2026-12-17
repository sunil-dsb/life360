import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { GeoJSONSource, Layer, Marker } from "@maplibre/maplibre-react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { circlePolygon, iconForKind, placeKindFromName } from "@/features/locations/utils/geo";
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
};

/** Geofence radius circle for the selected place only. */
export function PlaceCircles({ places, selectedPlaceId = null }: PlaceCirclesProps) {
  const selectedPlace = selectedPlaceId
    ? places.find((place) => place.id === selectedPlaceId)
    : null;
  if (!selectedPlace) return null;

  const sourceId = `place-circle-${selectedPlace.id}`;
  return (
    <GeoJSONSource
      id={sourceId}
      data={circlePolygon(
        selectedPlace.lat,
        selectedPlace.lng,
        selectedPlace.radiusMeters
      )}
    >
      <Layer
        type="fill"
        id={`${sourceId}-fill`}
        source={sourceId}
        paint={{
          "fill-color": GLASS_PURPLE,
          "fill-opacity": 0.18,
        }}
      />
      <Layer
        type="line"
        id={`${sourceId}-line`}
        source={sourceId}
        paint={{
          "line-color": GLASS_PURPLE,
          "line-width": 2,
          "line-opacity": 0.7,
        }}
      />
    </GeoJSONSource>
  );
}

type PlaceMarkersProps = {
  places: MapPlace[];
  selectedPlaceId?: string | null;
  onPlacePress?: (place: MapPlace) => void;
};

/** Place icon pins. The selected place renders last with a name pill above it. */
export function PlaceMarkers({
  places,
  selectedPlaceId = null,
  onPlacePress,
}: PlaceMarkersProps) {
  const orderedPlaces = [
    ...places.filter((place) => place.id !== selectedPlaceId),
    ...places.filter((place) => place.id === selectedPlaceId),
  ];

  return (
    <>
      {orderedPlaces.map((place) => {
        const isSelected = selectedPlaceId === place.id;
        const iconName = iconForKind(placeKindFromName(place.name)) as keyof typeof Ionicons.glyphMap;
        return (
          <Marker
            key={`place-${place.id}`}
            id={`place-${place.id}`}
            lngLat={[place.lng, place.lat]}
            anchor="bottom"
            onPress={
              onPlacePress
                ? (event) => {
                    event.stopPropagation?.();
                    onPlacePress(place);
                  }
                : undefined
            }
          >
            <View style={styles.markerWrap} accessibilityLabel={place.name}>
              {isSelected && (
                <View style={styles.placeLabel} pointerEvents="none">
                  <Text style={styles.placeLabelText} numberOfLines={1}>
                    {place.name}
                  </Text>
                </View>
              )}
              <View style={[styles.placePin, isSelected && styles.placePinSelected]}>
                <Ionicons
                  name={iconName}
                  size={isSelected ? 20 : 17}
                  color={GLASS_PURPLE}
                />
              </View>
            </View>
          </Marker>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  markerWrap: {
    alignItems: "center",
  },
  placeLabel: {
    marginBottom: 6,
    maxWidth: 180,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 4,
  },
  placeLabelText: {
    color: "#1F1F24",
    fontSize: 14,
    fontWeight: "600",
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
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 3,
    shadowOpacity: 0.3,
    elevation: 8,
  },
});
