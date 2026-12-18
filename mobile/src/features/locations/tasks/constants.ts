import * as Location from "expo-location";

import { APP_CONFIG } from "@/lib/config";

export const BACKGROUND_LOCATION_TASK = "BACKGROUND_LOCATION_TASK";

export type SamplingMode = "moving" | "stationary";

export interface SamplingProfile {
  accuracy: Location.LocationAccuracy;
  distanceInterval: number;
  timeInterval: number;
  foregroundService: {
    notificationTitle: string;
    notificationBody: string;
    notificationColor: string;
  };
}

/**
 * Moving/default: 30s (the background baseline). Stationary: 60s + balanced
 * accuracy + distance gate, trading a little freshness for much less GPS wake.
 */
export function samplingProfile(mode: SamplingMode): SamplingProfile {
  return {
    accuracy: mode === "moving" ? Location.Accuracy.High : Location.Accuracy.Balanced,
    distanceInterval:
      mode === "moving"
        ? APP_CONFIG.backgroundLocationDistanceInterval
        : APP_CONFIG.backgroundLocationStationaryDistanceInterval,
    timeInterval:
      mode === "moving"
        ? APP_CONFIG.backgroundLocationTimeInterval
        : APP_CONFIG.backgroundLocationStationaryTimeInterval,
    foregroundService: {
      notificationTitle: "SafeCordon Location Tracking",
      notificationBody:
        mode === "moving"
          ? "Sharing your location with your Circle"
          : "Standby — sharing your location with your Circle",
      notificationColor: "#007AFF",
    },
  };
}

export interface SamplingState {
  mode: SamplingMode;
  movingHits: number;
  stillSince: number | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAt: number | null;
}

export const DEFAULT_SAMPLING_STATE: SamplingState = {
  mode: "moving",
  movingHits: 0,
  stillSince: null,
  lastLat: null,
  lastLng: null,
  lastAt: null,
};
