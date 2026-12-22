import type { ImageSourcePropType } from "react-native";

import pinMorning from "../../../../assets/pins/pin-morning.png";
import pinMorningActive from "../../../../assets/pins/pin-morning-active.png";
import pinAfternoon from "../../../../assets/pins/pin-afternoon.png";
import pinAfternoonActive from "../../../../assets/pins/pin-afternoon-active.png";
import pinEvening from "../../../../assets/pins/pin-evening.png";
import pinEveningActive from "../../../../assets/pins/pin-evening-active.png";
import pinNight from "../../../../assets/pins/pin-night.png";
import pinNightActive from "../../../../assets/pins/pin-night-active.png";
import type { TimeOfDayKey } from "./timeOfDay";

/** Resting pin artwork used in the legend, timeline and pin detail card. */
export const PIN_ART: Record<TimeOfDayKey, ImageSourcePropType> = {
  morning: pinMorning,
  afternoon: pinAfternoon,
  evening: pinEvening,
  night: pinNight,
};

/** Active (halo) artwork for the selected pin on the map. */
export const PIN_ART_ACTIVE: Record<TimeOfDayKey, ImageSourcePropType> = {
  morning: pinMorningActive,
  afternoon: pinAfternoonActive,
  evening: pinEveningActive,
  night: pinNightActive,
};

/** Stable MapLibre image ids for each time-of-day bucket. */
export const PIN_IMAGE_KEYS: Record<
  TimeOfDayKey,
  { base: string; active: string }
> = {
  morning: { base: "history-pin-morning", active: "history-pin-morning-active" },
  afternoon: {
    base: "history-pin-afternoon",
    active: "history-pin-afternoon-active",
  },
  evening: { base: "history-pin-evening", active: "history-pin-evening-active" },
  night: { base: "history-pin-night", active: "history-pin-night-active" },
};

/**
 * Sprite geometry shared with the map layer and the animated selected-pin
 * marker. The PNG canvas is 208x272 sprite pixels with the pin tip 32 px
 * above the bottom edge; icon-size 0.17 renders a resting pin at ~35x46 dp.
 */
export const HISTORY_PIN_SPRITE_WIDTH = 208;
export const HISTORY_PIN_SPRITE_HEIGHT = 272;
export const HISTORY_PIN_SPRITE_TIP_INSET = 32;
export const HISTORY_PIN_ICON_SIZE = 0.17;
export const HISTORY_PIN_BASE_WIDTH = HISTORY_PIN_SPRITE_WIDTH * HISTORY_PIN_ICON_SIZE;
export const HISTORY_PIN_BASE_HEIGHT = HISTORY_PIN_SPRITE_HEIGHT * HISTORY_PIN_ICON_SIZE;
export const HISTORY_PIN_TIP_INSET = HISTORY_PIN_SPRITE_TIP_INSET * HISTORY_PIN_ICON_SIZE;

/** Image registry passed to MapLibre's <Images /> component. */
export const PIN_LAYER_IMAGES: Record<string, { source: ImageSourcePropType }> = {
  [PIN_IMAGE_KEYS.morning.base]: { source: pinMorning },
  [PIN_IMAGE_KEYS.morning.active]: { source: pinMorningActive },
  [PIN_IMAGE_KEYS.afternoon.base]: { source: pinAfternoon },
  [PIN_IMAGE_KEYS.afternoon.active]: { source: pinAfternoonActive },
  [PIN_IMAGE_KEYS.evening.base]: { source: pinEvening },
  [PIN_IMAGE_KEYS.evening.active]: { source: pinEveningActive },
  [PIN_IMAGE_KEYS.night.base]: { source: pinNight },
  [PIN_IMAGE_KEYS.night.active]: { source: pinNightActive },
};
