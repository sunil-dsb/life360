import {
  GeoJSONSource,
  Images,
  Layer,
  type PressEventWithFeatures,
} from "@maplibre/maplibre-react-native";
import type { ExpressionSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { NativeSyntheticEvent } from "react-native";

import pinMorning from "../../../../assets/pins/pin-morning.png";
import pinAfternoon from "../../../../assets/pins/pin-afternoon.png";
import pinEvening from "../../../../assets/pins/pin-evening.png";
import pinNight from "../../../../assets/pins/pin-night.png";
import type { HistoryPinCollection, HistoryPinProps } from "../utils/historyPins";

/**
 * Colored location-history pins for the MapLibre map.
 *
 * Uses a Symbol layer over a GeoJSON source (one native draw call for all
 * pins) instead of a React Native Marker per point, so a full day of points
 * can render smoothly. Must be rendered as a child of <Map>.
 */

const PIN_IMAGES = {
  "history-pin-morning": pinMorning,
  "history-pin-afternoon": pinAfternoon,
  "history-pin-evening": pinEvening,
  "history-pin-night": pinNight,
};

const ICON_IMAGE_EXPRESSION: ExpressionSpecification = [
  "match",
  ["get", "bucket"],
  "morning",
  "history-pin-morning",
  "afternoon",
  "history-pin-afternoon",
  "evening",
  "history-pin-evening",
  "night",
  "history-pin-night",
  "history-pin-night",
];

type HistoryPinsLayerProps = {
  id: string;
  data: HistoryPinCollection;
  /** Bitmap size multiplier. Pins render ~32x43dp at 0.6. */
  iconSize?: number;
  onPinPress?: (pin: HistoryPinProps) => void;
};

export function HistoryPinsLayer({
  id,
  data,
  iconSize = 0.6,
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
      <Images images={PIN_IMAGES} />
      <GeoJSONSource id={id} data={data} onPress={handlePress}>
        <Layer
          type="symbol"
          id={`${id}-symbol`}
          source={id}
          layout={{
            "icon-image": ICON_IMAGE_EXPRESSION,
            "icon-size": iconSize,
            "icon-anchor": "bottom",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "symbol-sort-key": ["get", "order"],
          } as any}
        />
      </GeoJSONSource>
    </>
  );
}

HistoryPinsLayer.displayName = "HistoryPinsLayer";
