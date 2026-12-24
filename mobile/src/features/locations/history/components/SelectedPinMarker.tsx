import React, { useCallback, useEffect, useState } from "react";
import { Image, StyleSheet } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { HistoryPin } from "../historyPins";
import {
  HISTORY_PIN_BASE_HEIGHT,
  HISTORY_PIN_BASE_WIDTH,
  HISTORY_PIN_TIP_INSET,
  PIN_ART_ACTIVE,
} from "../pinArt";

const ENTER_MS = 260;
const EXIT_MS = 200;

type SelectedPinMarkerProps = {
  pin: HistoryPin | null;
  reduceMotion?: boolean;
  onPress?: () => void;
};

type AnimatedPinMarkerProps = {
  pin: HistoryPin;
  mode: "enter" | "exit";
  reduceMotion: boolean;
  onPress?: () => void;
  onExited?: (pin: HistoryPin) => void;
};

function pinKey(pin: HistoryPin): string {
  return `${pin.id}:${pin.firstMs}:${pin.lat}:${pin.lng}`;
}

function AnimatedPinMarker({
  pin,
  mode,
  reduceMotion,
  onPress,
  onExited,
}: AnimatedPinMarkerProps) {
  const progress = useSharedValue(mode === "enter" ? 0 : 1);
  const notifyExited = useCallback(() => {
    onExited?.(pin);
  }, [onExited, pin]);

  useEffect(() => {
    cancelAnimation(progress);

    if (mode === "enter") {
      if (reduceMotion) {
        progress.value = 1;
        return undefined;
      }
      progress.value = 0;
      progress.value = withTiming(1, {
        duration: ENTER_MS,
        easing: Easing.out(Easing.cubic),
      });
      return undefined;
    }

    if (reduceMotion) {
      progress.value = 0;
      scheduleOnRN(notifyExited);
      return undefined;
    }
    progress.value = withTiming(
      0,
      {
        duration: EXIT_MS,
        easing: Easing.in(Easing.cubic),
      },
      (finished) => {
        if (finished) {
          scheduleOnRN(notifyExited);
        }
      }
    );
    return undefined;
  }, [mode, pin, progress, reduceMotion, notifyExited]);

  // progress 0 = resting size / invisible, 1 = 2x selected with halo visible.
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 1 + progress.value }],
  }));

  return (
    <Marker
      id={mode === "exit" ? "history-exiting-pin" : "history-selected-pin"}
      lngLat={[pin.lng, pin.lat]}
      anchor="bottom"
      // Matches the symbol layer's icon-offset: the sprite has transparent
      // pixels below the tip, so the image bottom sits slightly below the
      // coordinate while the actual pin tip lands exactly on it.
      offset={[0, HISTORY_PIN_TIP_INSET]}
      style={mode === "exit" ? styles.exitingMarker : styles.selectedMarker}
      pointerEvents={mode === "exit" ? "none" : "auto"}
      onPress={
        mode === "enter"
          ? (event) => {
              event.stopPropagation?.();
              onPress?.();
            }
          : undefined
      }
    >
      <Animated.View style={[styles.pinWrap, animatedStyle]}>
        <Image
          source={PIN_ART_ACTIVE[pin.bucket]}
          style={styles.pinImage}
          resizeMode="contain"
          accessible={false}
        />
      </Animated.View>
    </Marker>
  );
}

/**
 * Animated highlight for the selected history pin.
 *
 * MapLibre's symbol `icon-size` is a layout property with no transition
 * support, so the base pins stay in the GeoJSON symbol layer while the
 * selected pin is drawn as a native Marker on top. That lets Reanimated
 * scale the active (halo) artwork 1x -> 2x around the pin tip, keep the tip
 * glued to its coordinate, and shrink/fade out a previously selected pin.
 */
export function SelectedPinMarker({
  pin,
  reduceMotion = false,
  onPress,
}: SelectedPinMarkerProps) {
  const [trackedPin, setTrackedPin] = useState<HistoryPin | null>(pin);
  const [exitingPin, setExitingPin] = useState<HistoryPin | null>(null);

  // When the selection changes, keep the outgoing pin briefly so it can
  // animate back down while the new pin grows (derived state during render).
  if (pin !== trackedPin) {
    setTrackedPin(pin);
    if (trackedPin) setExitingPin(trackedPin);
  }

  const handleExited = useCallback((exited: HistoryPin) => {
    setExitingPin((current) => (current === exited ? null : current));
  }, []);

  return (
    <>
      {exitingPin ? (
        <AnimatedPinMarker
          key={`exit:${pinKey(exitingPin)}`}
          pin={exitingPin}
          mode="exit"
          reduceMotion={reduceMotion}
          onExited={handleExited}
        />
      ) : null}
      {pin ? (
        <AnimatedPinMarker
          key={`enter:${pinKey(pin)}`}
          pin={pin}
          mode="enter"
          reduceMotion={reduceMotion}
          onPress={onPress}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  selectedMarker: {
    zIndex: 40,
  },
  exitingMarker: {
    zIndex: 39,
  },
  pinWrap: {
    width: HISTORY_PIN_BASE_WIDTH,
    height: HISTORY_PIN_BASE_HEIGHT,
    // Scale around the pin tip (not the image center) so the point stays
    // anchored at the coordinate while growing 2x.
    transformOrigin: [
      HISTORY_PIN_BASE_WIDTH / 2,
      HISTORY_PIN_BASE_HEIGHT - HISTORY_PIN_TIP_INSET,
      0,
    ],
  },
  pinImage: {
    width: HISTORY_PIN_BASE_WIDTH,
    height: HISTORY_PIN_BASE_HEIGHT,
  },
});

SelectedPinMarker.displayName = "SelectedPinMarker";
