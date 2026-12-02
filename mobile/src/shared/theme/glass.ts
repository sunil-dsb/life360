import type { ViewStyle } from "react-native";

/**
 * Life360-style glass tokens. Every floating surface uses these so the map
 * controls look like a single frosted-glass sheet, per the reference.
 */

export const GLASS_PURPLE = "#7C3AED";
export const GLASS_PURPLE_DARK = "#4B2188";
export const GLASS_INK = "#3A3A3E";
export const GLASS_INK_MUTED = "#6B6B73";
export const GLASS_BORDER = "#FFFFFF";
export const GLASS_SHADOW_BLACK = "#000000";

export const GLASS_RADIUS_LG = 20;
export const GLASS_RADIUS_MD = 14;
export const GLASS_RADIUS_SM = 10;
export const GLASS_BUTTON_SIZE = 48;
export const GLASS_BUTTON_SMALL = 40;

export const glassSurface = (tint = "light"): ViewStyle => {
  const base: ViewStyle = {
    backgroundColor: tint === "dark" ? "rgba(10, 8, 24, 0.45)" : "rgba(255, 255, 255, 0.5)",
    borderColor: GLASS_BORDER,
    borderWidth: 1,
    borderRadius: GLASS_RADIUS_LG,
    overflow: "hidden",
  };
  return base;
};

export const glassCard = (): ViewStyle => ({
  backgroundColor: "rgba(255, 255, 255, 0.82)",
  borderColor: GLASS_BORDER,
  borderWidth: 1,
  borderRadius: GLASS_RADIUS_LG,
  overflow: "hidden",
  elevation: 4,
  shadowColor: GLASS_SHADOW_BLACK,
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.14,
  shadowRadius: 16,
});

export const glassButton = (): ViewStyle => ({
  backgroundColor: "rgba(255, 255, 255, 0.82)",
  borderColor: GLASS_BORDER,
  borderWidth: 1,
  borderRadius: GLASS_RADIUS_MD,
  overflow: "hidden",
  justifyContent: "center",
  alignItems: "center",
  elevation: 3,
  shadowColor: GLASS_SHADOW_BLACK,
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.12,
  shadowRadius: 8,
});

export const glassSheet = (): ViewStyle => ({
  backgroundColor: "rgba(255, 255, 255, 0.85)",
  borderColor: GLASS_BORDER,
  borderWidth: 1,
  borderTopLeftRadius: GLASS_RADIUS_LG,
  borderTopRightRadius: GLASS_RADIUS_LG,
  overflow: "hidden",
  elevation: 8,
  shadowColor: GLASS_SHADOW_BLACK,
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.2,
  shadowRadius: 20,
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
