import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import {
  Camera,
  Map,
  type CameraRef,
} from "@maplibre/maplibre-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MAP_STYLE_STREETS } from "@/lib/mapStyles";
import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import { haversineMeters } from "../../utils/geo";
import type {
  HistoryItem,
  LngLatBounds,
} from "../dayStory";
import type { HistoryPinData } from "../historyPins";
import { HistoryPinsLayer } from "./HistoryPinsLayer";
import { SelectedPinMarker } from "./SelectedPinMarker";

type HistoryMapProps = {
  pinData: HistoryPinData | null;
  /** Pin to draw at 2x (selected by map tap or linked from the timeline). */
  activePinId: string | null;
  selectedItem: HistoryItem | null;
  /** Actual visible sheet height for the current snap, in dp. */
  visibleSheetHeight: number;
  /** Half-height sheet measurement used when focusing a timeline item. */
  halfSheetHeight: number;
  dayKey: string;
  fallbackCenter: [number, number] | null;
  onSelectPin: (pinId: string) => void;
  onPressBackground: () => void;
};

// fitBounds zooms to rooftops when a day only covers one place. Below these
// spans we show neighbourhood context instead.
const WHOLE_DAY_MIN_SPAN_METERS = 400;
const WHOLE_DAY_NEIGHBOURHOOD_ZOOM = 15.4;
const ITEM_MIN_SPAN_METERS = 120;
const ITEM_NEIGHBOURHOOD_ZOOM = 16.2;

function boundsSpanMeters([west, south, east, north]: LngLatBounds): number {
  const midLat = (south + north) / 2;
  const midLng = (west + east) / 2;
  const width = haversineMeters(midLat, west, midLat, east);
  const height = haversineMeters(south, midLng, north, midLng);
  return Math.max(width, height);
}

function itemBounds(item: HistoryItem): LngLatBounds | null {
  if (item.kind === "stop") {
    return [item.lng, item.lat, item.lng, item.lat];
  }
  if (item.kind === "gap") {
    const lngs = [item.from[0], item.to[0]];
    const lats = [item.from[1], item.to[1]];
    return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
  }
  if (item.path.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of item.path) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

/**
 * Map layer for the member day story: time-of-day pins and camera
 * choreography. No route or gap lines are ever drawn between pins.
 */
export function HistoryMap({
  pinData,
  activePinId,
  selectedItem,
  visibleSheetHeight,
  halfSheetHeight,
  dayKey,
  fallbackCenter,
  onSelectPin,
  onPressBackground,
}: HistoryMapProps) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotionEnabled();
  const cameraRef = useRef<CameraRef | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const visibleSheetRef = useRef(visibleSheetHeight);
  useEffect(() => {
    visibleSheetRef.current = visibleSheetHeight;
  }, [visibleSheetHeight]);

  const lastFitKey = useRef<string | null>(null);
  const lastFocusedKey = useRef<string | null>(null);
  const hadFocusedItemRef = useRef(false);

  const activePin = useMemo(
    () =>
      activePinId
        ? pinData?.pins.find((pin) => pin.id === activePinId) ?? null
        : null,
    [pinData, activePinId],
  );

  const fitWholeDay = useCallback(
    (animated: boolean) => {
      const bounds = pinData?.bounds;
      if (!bounds) return;
      const [west, south, east, north] = bounds;
      const padding = {
        top: insets.top + 102,
        bottom: visibleSheetRef.current + 24,
        left: 40,
        right: 40,
      };
      const center: [number, number] = [(west + east) / 2, (south + north) / 2];
      const duration = animated ? 450 : 0;
      if (boundsSpanMeters(bounds) < WHOLE_DAY_MIN_SPAN_METERS) {
        cameraRef.current?.flyTo({
          center,
          zoom: WHOLE_DAY_NEIGHBOURHOOD_ZOOM,
          padding,
          duration,
          easing: "ease",
        });
        return;
      }
      cameraRef.current?.fitBounds([west, south, east, north], {
        padding,
        duration,
        easing: "ease",
      });
    },
    [pinData, insets.top],
  );

  // Fit the day once data arrives (or when the day changes). A day with no
  // pins falls back to a neighbourhood view instead of a world map.
  useEffect(() => {
    if (!mapReady || !pinData) return;
    const key = `${dayKey}:${pinData.fitKey}`;
    if (lastFitKey.current === key) return;
    lastFitKey.current = key;
    lastFocusedKey.current = null;
    hadFocusedItemRef.current = false;
    if (pinData.bounds) {
      fitWholeDay(true);
      return;
    }
    if (fallbackCenter) {
      cameraRef.current?.jumpTo({
        center: fallbackCenter,
        zoom: 14.6,
        padding: {
          top: insets.top + 102,
          bottom: visibleSheetRef.current + 24,
          left: 32,
          right: 32,
        },
      });
    }
  }, [mapReady, pinData, dayKey, fallbackCenter, fitWholeDay, insets.top]);

  // Focus the timeline item selected in the sheet. Camera movement only ,
  // no connecting line is drawn for trips or gaps.
  useEffect(() => {
    if (!mapReady) return;
    if (!selectedItem) {
      lastFocusedKey.current = null;
      if (hadFocusedItemRef.current) {
        hadFocusedItemRef.current = false;
        if (pinData?.bounds) fitWholeDay(true);
      }
      return;
    }
    hadFocusedItemRef.current = true;
    const key = `${dayKey}:${selectedItem.id}`;
    if (lastFocusedKey.current === key) return;
    lastFocusedKey.current = key;

    const padding = {
      top: insets.top + 96,
      bottom: halfSheetHeight + 24,
      left: 32,
      right: 32,
    };

    if (selectedItem.kind === "stop") {
      cameraRef.current?.flyTo({
        center: [selectedItem.lng, selectedItem.lat],
        zoom: 15.8,
        padding,
        duration: 560,
        easing: "ease",
      });
      return;
    }

    const bounds = itemBounds(selectedItem);
    if (!bounds) return;
    const [west, south, east, north] = bounds;
    const center: [number, number] = [(west + east) / 2, (south + north) / 2];
    if (boundsSpanMeters(bounds) < ITEM_MIN_SPAN_METERS) {
      cameraRef.current?.flyTo({
        center,
        zoom: ITEM_NEIGHBOURHOOD_ZOOM,
        padding,
        duration: 560,
        easing: "ease",
      });
      return;
    }
    cameraRef.current?.fitBounds([west, south, east, north], {
      padding,
      duration: 560,
      easing: "ease",
    });
  }, [mapReady, selectedItem, dayKey, insets.top, halfSheetHeight, pinData, fitWholeDay]);

  return (
    <Map
      style={StyleSheet.absoluteFill}
      mapStyle={MAP_STYLE_STREETS}
      logo={false}
      attribution
      androidView="texture"
      onDidFinishLoadingMap={() => setMapReady(true)}
      onPress={onPressBackground}
    >
      <Camera
        ref={cameraRef}
        initialViewState={{
          center: fallbackCenter ?? [0, 0],
          zoom: fallbackCenter ? 14.2 : 1,
        }}
        maxZoom={18.5}
      />

      {pinData && pinData.pinCount > 0 ? (
        <HistoryPinsLayer
          id="member-history-pins"
          data={pinData.collection}
          onPinPress={(pin) => onSelectPin(pin.id)}
        />
      ) : null}

      <SelectedPinMarker
        pin={activePin}
        reduceMotion={reduceMotion}
        onPress={() => {
          if (activePin) onSelectPin(activePin.id);
        }}
      />
    </Map>
  );
}
