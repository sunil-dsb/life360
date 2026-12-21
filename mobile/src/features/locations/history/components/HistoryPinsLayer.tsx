import React, { useMemo } from "react";
import {
  GeoJSONSource,
  Images,
  Layer,
  type PressEventWithFeatures,
} from "@maplibre/maplibre-react-native";
import type { ExpressionSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { NativeSyntheticEvent } from "react-native";

import type {
  HistoryPinCollection,
  HistoryPinFeature,
  HistoryPinProps,
} from "../historyPins";
import {
  PIN_IMAGE_KEYS,
  PIN_LAYER_IMAGES,
} from "../pinArt";

/**
 * Time-of-day pins for the MapLibre map.
 *
 * Uses a Symbol layer over a GeoJSON source (one native draw call for all
 * pins) instead of a React Native Marker per point, so a full day of points
 * renders smoothly. Must be rendered as a child of <Map>.
 */

// The sprite canvas is 208x272px; 0.17 renders a resting pin at ~35x46dp.
const ICON_SIZE = 0.17;
const ACTIVE_ICON_SIZE = 0.2;

const ICON_IMAGE_EXPRESSION: ExpressionSpecification = [
  "match",
  ["get", "bucket"],
  "morning",
  PIN_IMAGE_KEYS.morning.base,
  "afternoon",
  PIN_IMAGE_KEYS.afternoon.base,
  "evening",
  PIN_IMAGE_KEYS.evening.base,
  "night",
  PIN_IMAGE_KEYS.night.base,
  PIN_IMAGE_KEYS.night.base,
];

const ACTIVE_ICON_IMAGE_EXPRESSION: ExpressionSpecification = [
  "match",
  ["get", "bucket"],
  "morning",
  PIN_IMAGE_KEYS.morning.active,
  "afternoon",
  PIN_IMAGE_KEYS.afternoon.active,
  "evening",
  PIN_IMAGE_KEYS.evening.active,
  "night",
  PIN_IMAGE_KEYS.night.active,
  PIN_IMAGE_KEYS.night.active,
];

type HistoryPinsLayerProps = {
  id: string;
  data: HistoryPinCollection;
  selectedPin?: HistoryPinFeature | null;
  onPinPress?: (pin: HistoryPinProps) => void;
};

export function HistoryPinsLayer({
  id,
  data,
  selectedPin = null,
  onPinPress,
}: HistoryPinsLayerProps) {
  const selectedData = useMemo<HistoryPinCollection>(
    () => ({
      type: "FeatureCollection",
      features: selectedPin ? [selectedPin] : [],
    }),
    [selectedPin],
  );

  const handlePress = (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
    // Don't let the tap bubble to the map's background press handler.
    (event as unknown as { stopPropagation?: () => void }).stopPropagation?.();
    const feature = event.nativeEvent.features?.[0];
    const properties = feature?.properties;
    if (!properties) return;
    onPinPress?.(properties as unknown as HistoryPinProps);
  };

  return (
    <>
      <Images images={PIN_LAYER_IMAGES} />
      <GeoJSONSource id={id} data={data} onPress={handlePress}>
        <Layer
          type="symbol"
          id={`${id}-symbol`}
          source={id}
          layout={{
            "icon-image": ICON_IMAGE_EXPRESSION,
            "icon-size": ICON_SIZE,
            "icon-anchor": "bottom",
            // Align the pin tip (32 sprite px above the canvas bottom) with
            // the coordinate anchor; multiplied by icon-size in MapLibre.
            "icon-offset": [0, 32],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "symbol-sort-key": ["get", "order"],
          }}
        />
      </GeoJSONSource>
      {selectedPin ? (
        <GeoJSONSource id={`${id}-selected`} data={selectedData} onPress={handlePress}>
          <Layer
            type="symbol"
            id={`${id}-selected-symbol`}
            source={`${id}-selected`}
            layout={{
              "icon-image": ACTIVE_ICON_IMAGE_EXPRESSION,
              "icon-size": ACTIVE_ICON_SIZE,
              "icon-anchor": "bottom",
              "icon-offset": [0, 32],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "symbol-sort-key": ["get", "order"],
            }}
          />
        </GeoJSONSource>
      ) : null}
    </>
  );
}

HistoryPinsLayer.displayName = "HistoryPinsLayer";
