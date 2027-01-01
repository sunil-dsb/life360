import {
  GeoJSONSource,
  Layer,
  type PressEventWithFeatures,
} from "@maplibre/maplibre-react-native";
import type { NativeSyntheticEvent } from "react-native";

import { GLASS_PURPLE } from "@/shared/theme/glass";
import { PIN_PURPLE } from "./MemberPin";

type PinThreadsLayerProps = {
  /** Unique prefix per Map instance so stacked screens never share layer IDs. */
  idPrefix: string;
  lines: GeoJSON.FeatureCollection;
  dots: GeoJSON.FeatureCollection;
  onDotPress?: (userId: string) => void;
};

/**
 * Renders exact-spot GPS pinpoint dots and smooth curved Bezier threads up to
 * fanned member avatars on MapLibre's GL layer so stems lock to the map with zero lag.
 * Must render inside <Map> before member <Marker> elements.
 */
export function PinThreadsLayer({
  idPrefix,
  lines,
  dots,
  onDotPress,
}: PinThreadsLayerProps) {
  const threadsSourceId = `${idPrefix}-pin-threads`;
  const dotsSourceId = `${idPrefix}-pin-dots`;

  const handleDotPress = (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
    (event as unknown as { stopPropagation?: () => void }).stopPropagation?.();
    const userId = event.nativeEvent.features?.[0]?.properties?.userId;
    if (typeof userId === "string" && userId.length > 0) {
      onDotPress?.(userId);
    }
  };

  return (
    <>
      <GeoJSONSource id={threadsSourceId} data={lines}>
        <Layer
          type="line"
          id={`${threadsSourceId}-casing`}
          source={threadsSourceId}
          layout={{
            "line-cap": "round",
            "line-join": "round",
          }}
          paint={{
            "line-color": "rgba(255, 255, 255, 0.94)",
            "line-width": 4.5,
          }}
        />
        <Layer
          type="line"
          id={`${threadsSourceId}-core`}
          source={threadsSourceId}
          layout={{
            "line-cap": "round",
            "line-join": "round",
          }}
          paint={{
            "line-color": [
              "case",
              ["==", ["get", "selected"], 1],
              GLASS_PURPLE,
              "#5B21B6",
            ] as any,
            "line-width": [
              "case",
              ["==", ["get", "selected"], 1],
              2.6,
              2.1,
            ] as any,
            "line-opacity": 0.92,
          }}
        />
      </GeoJSONSource>

      <GeoJSONSource id={dotsSourceId} data={dots} onPress={handleDotPress}>
        <Layer
          type="circle"
          id={`${dotsSourceId}-halo`}
          source={dotsSourceId}
          paint={{
            "circle-radius": [
              "case",
              ["==", ["get", "selected"], 1],
              13,
              9.5,
            ] as any,
            "circle-color": GLASS_PURPLE,
            "circle-opacity": [
              "case",
              ["==", ["get", "selected"], 1],
              0.24,
              0.14,
            ] as any,
          }}
        />
        <Layer
          type="circle"
          id={`${dotsSourceId}-core`}
          source={dotsSourceId}
          paint={{
            "circle-radius": [
              "case",
              ["==", ["get", "selected"], 1],
              5.8,
              4.8,
            ] as any,
            "circle-color": [
              "case",
              ["==", ["get", "selected"], 1],
              GLASS_PURPLE,
              PIN_PURPLE,
            ] as any,
            "circle-stroke-width": 2.25,
            "circle-stroke-color": "#FFFFFF",
          }}
        />
        {/* Invisible expanded touch target so small GPS dots are easy to tap */}
        <Layer
          type="circle"
          id={`${dotsSourceId}-hit`}
          source={dotsSourceId}
          paint={{
            "circle-radius": 18,
            "circle-color": "#000000",
            "circle-opacity": 0.01,
          }}
        />
      </GeoJSONSource>
    </>
  );
}

PinThreadsLayer.displayName = "PinThreadsLayer";
