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

export const BUTTON_RADIUS = 16;
export const BUTTON_INK_DARK = "#241740";
export const BUTTON_INK_MUTED = "#7D768E";
export const BUTTON_INK_ROSE = "#C81E42";
export const BUTTON_INK_MINT = "#047857";
export const BUTTON_ACCENT_PURPLE = "#6D28D9";

export type ButtonSurfaceVariant =
  | "primary"
  | "secondary"
  | "danger"
  | "rose"
  | "mint"
  | "disabled";

export type ButtonHaloSize = "default" | "compact";

export const GLASS_BACKGROUND = "rgba(255, 255, 255, 0.48)";
export const GLASS_BACKGROUND_DARK = "rgba(10, 8, 24, 0.48)";
export const SCREEN_BACKGROUND = "#EFEEF4";
/** Soft top-of-screen wash used behind status bars and floating headers. */
export const TOP_SCRIM_COLOR = "#F8F6FB";
export const TOP_SCRIM_HEIGHT = 146;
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

const BUTTON_HALO_COLORS: Record<
  Exclude<ButtonSurfaceVariant, "disabled">,
  { edge: string; mid: string; outer: string }
> = {
  primary: {
    edge: "rgba(75, 33, 136, 0.22)",
    mid: "rgba(91, 33, 182, 0.22)",
    outer: "rgba(124, 58, 237, 0.13)",
  },
  secondary: {
    edge: "rgba(75, 33, 136, 0.09)",
    mid: "rgba(36, 0, 71, 0.10)",
    outer: "rgba(75, 33, 136, 0.06)",
  },
  danger: {
    edge: "rgba(190, 18, 60, 0.20)",
    mid: "rgba(225, 29, 72, 0.20)",
    outer: "rgba(239, 68, 68, 0.12)",
  },
  rose: {
    edge: "rgba(225, 29, 72, 0.16)",
    mid: "rgba(225, 29, 72, 0.11)",
    outer: "rgba(75, 33, 136, 0.05)",
  },
  mint: {
    edge: "rgba(16, 185, 129, 0.18)",
    mid: "rgba(16, 185, 129, 0.12)",
    outer: "rgba(75, 33, 136, 0.05)",
  },
};

const BUTTON_SURFACE_RECIPES: Record<
  Exclude<ButtonSurfaceVariant, "disabled">,
  { fallbackBg: string; gradient: string; bevel: string }
> = {
  primary: {
    fallbackBg: GLASS_PURPLE,
    gradient: "linear-gradient(155deg, #8A52F7 0%, #7333EB 52%, #5920C9 100%)",
    bevel:
      "inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 1px rgba(36, 0, 71, 0.22)",
  },
  secondary: {
    fallbackBg: "#FFFFFF",
    gradient: "linear-gradient(165deg, #FFFFFF 0%, #FAF8FF 62%, #F1ECF9 100%)",
    bevel: "inset 0 1px 0 rgba(255, 255, 255, 0.96)",
  },
  danger: {
    fallbackBg: GLASS_RED,
    gradient: "linear-gradient(155deg, #F45B69 0%, #E11D48 56%, #BE123C 100%)",
    bevel:
      "inset 0 1px 0 rgba(255, 255, 255, 0.26), inset 0 -1px 1px rgba(136, 19, 55, 0.24)",
  },
  rose: {
    fallbackBg: "#FFF7F8",
    gradient: "linear-gradient(165deg, #FFFFFF 0%, #FFF7F8 65%, #FEECEE 100%)",
    bevel: "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
  },
  mint: {
    fallbackBg: "#F3FCF8",
    gradient: "linear-gradient(165deg, #FFFFFF 0%, #F3FCF8 65%, #E6F9F1 100%)",
    bevel: "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
  },
};

/**
 * Omnidirectional (0, 0) 3-band Soft Tactile Elevation shadow matched to our
 * purple/porcelain/crimson theme. Put on an unclipped wrapper around the button.
 */
export const buttonHalo = (
  variant: ButtonSurfaceVariant,
  size: ButtonHaloSize = "default"
): ViewStyle => {
  if (variant === "disabled") {
    return {
      boxShadow: "0 0 0 1px rgba(124, 58, 237, 0.08)",
    };
  }
  const { edge, mid, outer } = BUTTON_HALO_COLORS[variant];
  if (size === "compact") {
    return {
      boxShadow: `0 0 0 1px ${edge}, 0 0 7px 0 ${mid}, 0 0 14px 1px ${outer}`,
    };
  }
  return {
    boxShadow: `0 0 0 1px ${edge}, 0 0 9px 0 ${mid}, 0 0 19px 1px ${outer}`,
  };
};

/** Satin/porcelain diagonal fill gradient + inner catchlight bevel for buttons. */
export const buttonSurface = (variant: ButtonSurfaceVariant): ViewStyle => {
  if (variant === "disabled") {
    return {
      backgroundColor: "rgba(124, 58, 237, 0.08)",
    };
  }
  const recipe = BUTTON_SURFACE_RECIPES[variant];
  return {
    backgroundColor: recipe.fallbackBg,
    backgroundImage: recipe.gradient,
    boxShadow: recipe.bevel,
  };
};

/**
 * Combined halo + gradient + bevel for single-element proper buttons where an
 * extra outer shadow wrapper isn't practical (pills, compact chips, dialogs).
 */
export const elevatedButtonStyle = (
  variant: ButtonSurfaceVariant,
  size: ButtonHaloSize = "default"
): ViewStyle => {
  const halo = buttonHalo(variant, size);
  if (variant === "disabled") {
    return {
      ...buttonSurface("disabled"),
      ...halo,
    };
  }
  const recipe = BUTTON_SURFACE_RECIPES[variant];
  return {
    backgroundColor: recipe.fallbackBg,
    backgroundImage: recipe.gradient,
    boxShadow: `${halo.boxShadow as string}, ${recipe.bevel}`,
  };
};

/** Translucent gradient + bevel for frosted map buttons inside GlassSurface. */
export const buttonGlassOverlay = (
  wash: "light" | "purple" | "rose"
): ViewStyle => {
  if (wash === "purple") {
    return {
      backgroundImage:
        "linear-gradient(155deg, rgba(138, 82, 247, 0.92) 0%, rgba(115, 51, 235, 0.92) 52%, rgba(89, 32, 201, 0.94) 100%)",
      boxShadow:
        "inset 0 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1px 1px rgba(36, 0, 71, 0.22)",
    };
  }
  if (wash === "rose") {
    return {
      backgroundImage:
        "linear-gradient(165deg, rgba(255, 255, 255, 0.94) 0%, rgba(255, 247, 248, 0.92) 65%, rgba(254, 236, 238, 0.92) 100%)",
      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.95)",
    };
  }
  return {
    backgroundImage:
      "linear-gradient(165deg, rgba(255, 255, 255, 0.94) 0%, rgba(250, 248, 255, 0.90) 62%, rgba(241, 236, 249, 0.90) 100%)",
    boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.96)",
  };
};

export const glassButton = (radius?: number): ViewStyle => ({
  backgroundColor: GLASS_BUTTON_WASH,
  borderRadius: radius ?? BUTTON_RADIUS,
  overflow: "hidden",
  justifyContent: "center",
  alignItems: "center",
  // Clear legacy downward elevation; outer Animated.View provides the 360° halo.
  elevation: 0,
  shadowColor: "transparent",
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0,
  shadowRadius: 0,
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
