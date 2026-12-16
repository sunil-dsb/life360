import type { ViewStyle } from "react-native";

/**
 * SafeCordon glass tokens. Every floating surface uses these so the map
 * controls look like a single frosted-glass sheet, per the reference.
 *
 * No borders anywhere: borders fight the blur and make surfaces look like
 * opaque cards instead of frosted glass.
 */

export const GLASS_PURPLE = "#7C3AED";
export const GLASS_PURPLE_DARK = "#4B2188";
export const GLASS_GREEN = "#10B981";
export const GLASS_RED = "#EF4444";

export const GLASS_INK = "#3A3A3E";
export const GLASS_INK_MUTED = "#6B6B73";
export const GLASS_INK_ON_PURPLE = "#FFFFFF";

export const GLASS_BACKGROUND = "rgba(255, 255, 255, 0.48)";
export const GLASS_BACKGROUND_DARK = "rgba(10, 8, 24, 0.48)";
export const SCREEN_BACKGROUND = "#EFEEF4";
export const GLASS_BUTTON_WASH = "rgba(255, 255, 255, 0.88)";
export const GLASS_BUTTON_WASH_PURPLE = "rgba(124, 58, 237, 0.88)";
export const GLASS_CARD_WASH = "rgba(255, 255, 255, 0.80)";
export const GLASS_SHEET_WASH = "rgba(255, 255, 255, 0.82)";
export const GLASS_DIVIDER = "rgba(255, 255, 255, 0.20)";
export const GLASS_SHADOW_BLACK = "#000000";

export const GLASS_RADIUS_LG = 20;
export const GLASS_RADIUS_MD = 14;
export const GLASS_RADIUS_SM = 10;
export const GLASS_RADIUS_PILL = 10;
export const GLASS_BUTTON_SIZE = 44;
export const GLASS_BUTTON_SMALL = 32;
export const GLASS_BUTTON_TINY = 20;

export const GLASS_BLUR_INTENSITY = 60;
export const GLASS_PRESS_SCALE = 0.92;

/**
 * Drop shadow recipe shared by every glass surface.
 * On Android API < 28 shadowColor is ignored (shadow is black), but elevation still works.
 */
export const glassShadow = (elevation = 8): ViewStyle => ({
  shadowColor: GLASS_SHADOW_BLACK,
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.18,
  shadowRadius: 12,
  elevation,
});

/**
 * Frosted surface: blurred background, no border, white wash.
 * Wrap in a GlassBlurTarget so Android 12+ gets real blur via BlurTargetView.
 */
export const glassSurface = (tint = "default"): ViewStyle => {
  const base: ViewStyle = {
    backgroundColor:
      tint === "dark" ? GLASS_BACKGROUND_DARK : GLASS_BACKGROUND,
    borderRadius: GLASS_RADIUS_LG,
    overflow: "hidden",
    ...glassShadow(6),
  };
  return base;
};

export const glassCard = (): ViewStyle => ({
  backgroundColor: GLASS_CARD_WASH,
  borderRadius: GLASS_RADIUS_LG,
  overflow: "hidden",
  elevation: 4,
  shadowColor: GLASS_SHADOW_BLACK,
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.14,
  shadowRadius: 16,
});

export const glassButton = (radius?: number): ViewStyle => ({
  backgroundColor: GLASS_BUTTON_WASH,
  borderRadius: radius ?? GLASS_RADIUS_MD,
  overflow: "hidden",
  justifyContent: "center",
  alignItems: "center",
  ...glassShadow(8),
});

export const glassSheet = (): ViewStyle => ({
  backgroundColor: GLASS_SHEET_WASH,
  borderTopLeftRadius: GLASS_RADIUS_LG,
  borderTopRightRadius: GLASS_RADIUS_LG,
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  overflow: "hidden",
  ...glassShadow(14),
});

export const handleDot: ViewStyle = {
  width: 36,
  height: 6,
  backgroundColor: "#CBD5E1",
  borderRadius: 3,
  alignSelf: "center",
};

export const purpleGlow: ViewStyle = {
  backgroundColor: "rgba(124, 58, 237, 0.35)",
  borderWidth: 2,
  borderColor: GLASS_PURPLE,
  borderRadius: 999,
  overflow: "hidden",
};
