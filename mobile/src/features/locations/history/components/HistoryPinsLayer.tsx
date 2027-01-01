import React from "react";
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
  HistoryPinProps,
} from "../historyPins";
import {
  HISTORY_PIN_ICON_SIZE,
  PIN_IMAGE_KEYS,
  PIN_LAYER_IMAGES,
} from "../pinArt";

/**
 * Time-of-day pins for the MapLibre map.
 *
 * Uses a Symbol layer over a GeoJSON source (one native draw call for all
 * pins) instead of a React Native Marker per point, so a full day of points
 * renders smoothly. The selected pin's animated 2x highlight is rendered
 * separately by SelectedPinMarker. Must be rendered as a child of <Map>.
 */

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

type HistoryPinsLayerProps = {
  id: string;
  data: HistoryPinCollection;
  onPinPress?: (pin: HistoryPinProps) => void;
};

export function HistoryPinsLayer({
  id,
  data,
  onPinPress,
}: HistoryPinsLayerProps) {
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
            "icon-size": HISTORY_PIN_ICON_SIZE,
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
    </>
  );
}

HistoryPinsLayer.displayName = "HistoryPinsLayer";
