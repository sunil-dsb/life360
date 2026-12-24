import React, { useEffect, useMemo } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassIconButton } from "@/shared/components/GlassIconButton";
import { GlassSurface } from "@/shared/components/GlassSurface";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";

export type MapVisibilityFilter = "both" | "people" | "places";

const CARD_SIZE = 40;
const CARD_COUNT = 3;
const CARD_HEIGHT = CARD_SIZE * CARD_COUNT;
const LABEL_GAP = 10;
const BOTTOM_BAR_OFFSET = 20;
const MENU_BOTTOM_GAP = 12;

const OPTIONS = [
  {
    value: "both",
    label: "Both",
    icon: "eye-outline",
    accessibilityLabel: "Show both people and places",
  },
  {
    value: "people",
    label: "People",
    icon: "people-outline",
    accessibilityLabel: "Show people only",
  },
  {
    value: "places",
    label: "Places",
    icon: "location-outline",
    accessibilityLabel: "Show places only",
  },
] as const;

type MapVisibilityToggleProps = {
  value: MapVisibilityFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

type MapVisibilityMenuProps = {
  value: MapVisibilityFilter;
  onChange: (value: MapVisibilityFilter) => void;
  open: boolean;
};

/**
 * Compact map filter trigger. Purely controls what is drawn on the map;
 * location sharing, geofencing, and activity feeds are unaffected.
 */
export function MapVisibilityToggle({
  value,
  open,
  onOpenChange,
}: MapVisibilityToggleProps) {
  const selectedOption =
    OPTIONS.find((option) => option.value === value) ?? OPTIONS[0];
  const isFiltered = value !== "both";

  return (
    <View style={styles.triggerWrap}>
      <GlassIconButton
        icon="funnel-outline"
        buttonSize={CARD_SIZE}
        size={19}
        tint={isFiltered || open ? GLASS_PURPLE : GLASS_INK}
        onPress={() => onOpenChange(!open)}
        accessibilityLabel={`Map filter: ${selectedOption.label}. Change what is shown on the map`}
        accessibilityState={{ expanded: open }}
      />
      {isFiltered && <View pointerEvents="none" style={styles.activeDot} />}
    </View>
  );
}

/**
 * Single glass card holding the three icon-only options, unfolding upward from
 * the filter trigger. Labels float to the left of the card. Rendered as a
 * sibling overlay of the bottom bar so cards above the bar receive touches on
 * Android (touchables cannot receive touches outside their parent bounds).
 */
export function MapVisibilityMenu({
  value,
  onChange,
  open,
}: MapVisibilityMenuProps) {
  const insets = useSafeAreaInsets();
  const progress = useMemo(() => new Animated.Value(0), []);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: open ? 220 : 140,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [open, progress]);

  const scaleY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 1],
  });
  // Keep the card's bottom edge anchored while scaling around its center.
  const scaleCompensation = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [(CARD_HEIGHT / 2) * (1 - 0.35), 0],
  });
  const cardOpacity = progress.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 1, 1],
  });
  const labelOpacity = progress.interpolate({
    inputRange: [0.45, 1],
    outputRange: [0, 1],
  });
  const labelTranslateX = progress.interpolate({
    inputRange: [0.45, 1],
    outputRange: [8, 0],
  });

  return (
    <View
      pointerEvents={open ? "box-none" : "none"}
      style={[
        styles.menu,
        {
          bottom:
            insets.bottom +
            BOTTOM_BAR_OFFSET +
            CARD_SIZE +
            MENU_BOTTOM_GAP,
        },
      ]}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <View pointerEvents="box-none" style={styles.menuBody}>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.labels,
            { opacity: labelOpacity, transform: [{ translateX: labelTranslateX }] },
          ]}
        >
          {OPTIONS.map((option) => {
            const selected = option.value === value;
            return (
              <View key={option.value} style={styles.labelSlot}>
                <Text
                  style={[
                    styles.label,
                    selected ? styles.labelSelected : styles.labelIdle,
                  ]}
                  numberOfLines={1}
                >
                  {option.label}
                </Text>
              </View>
            );
          })}
        </Animated.View>

        <Animated.View
          style={[
            { opacity: cardOpacity },
            { transform: [{ translateY: scaleCompensation }] },
          ]}
        >
          <Animated.View style={{ transform: [{ scaleY }] }}>
            <GlassSurface style={styles.card} tint="default" intensity={60}>
              {OPTIONS.map((option, index) => {
                const selected = option.value === value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => onChange(option.value)}
                    style={({ pressed }) => [
                      styles.option,
                      index < OPTIONS.length - 1 && styles.optionDivider,
                      selected && styles.optionSelected,
                      pressed && styles.optionPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={option.accessibilityLabel}
                    accessibilityState={{ selected }}
                  >
                    <Ionicons
                      name={option.icon}
                      size={19}
                      color={selected ? GLASS_PURPLE : GLASS_INK_MUTED}
                    />
                  </Pressable>
                );
              })}
            </GlassSurface>
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  triggerWrap: {
    width: CARD_SIZE,
    height: CARD_SIZE,
  },
  activeDot: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  menu: {
    position: "absolute",
    right: 16,
    alignItems: "flex-end",
    // Above the map's transparent popover dismiss layer.
    zIndex: 60,
    elevation: 10,
  },
  menuBody: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: LABEL_GAP,
  },
  labels: {
    height: CARD_HEIGHT,
    alignItems: "flex-end",
  },
  labelSlot: {
    height: CARD_SIZE,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  label: {
    fontSize: 14,
    textShadowColor: "rgba(255, 255, 255, 0.95)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
    paddingHorizontal: 2,
  },
  labelIdle: {
    fontWeight: "500",
    color: GLASS_INK,
  },
  labelSelected: {
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  card: {
    width: CARD_SIZE,
    height: CARD_HEIGHT,
    borderRadius: 20,
  },
  option: {
    width: CARD_SIZE,
    height: CARD_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  optionDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(58, 58, 62, 0.12)",
  },
  optionSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.14)",
  },
  optionPressed: {
    opacity: 0.65,
  },
});
