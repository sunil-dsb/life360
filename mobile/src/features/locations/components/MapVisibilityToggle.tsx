import React, { useEffect, useMemo } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassIconButton } from "@/shared/components/GlassIconButton";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";

export type MapVisibilityFilter = "both" | "people" | "places";

const CARD_SIZE = 40;
const ROW_HEIGHT = 44;
const BOTTOM_BAR_OFFSET = 20;
const MENU_BOTTOM_GAP = 10;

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
 * Single crisp white popover card containing icon + label + checkmark rows so
 * options remain 100% readable over satellite imagery, dark maps, and pins.
 * Rendered as a sibling overlay of the bottom bar so touches above the bar
 * are always received on Android.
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
      duration: open ? 180 : 120,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [open, progress]);

  const opacity = progress;
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [10, 0],
  });
  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1],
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
      <Animated.View
        style={[
          styles.shadowWrap,
          { opacity, transform: [{ translateY }, { scale }] },
        ]}
      >
        <View style={styles.card}>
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
                  size={18}
                  color={selected ? GLASS_PURPLE : GLASS_INK_MUTED}
                />
                <Text
                  style={[
                    styles.label,
                    selected ? styles.labelSelected : styles.labelIdle,
                  ]}
                  numberOfLines={1}
                >
                  {option.label}
                </Text>
                {selected ? (
                  <Ionicons
                    name="checkmark"
                    size={16}
                    color={GLASS_PURPLE}
                    style={styles.check}
                  />
                ) : (
                  <View style={styles.checkSpacer} />
                )}
              </Pressable>
            );
          })}
        </View>
      </Animated.View>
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
  },
  shadowWrap: {
    borderRadius: 18,
    // Use boxShadow instead of Android `elevation` so fading popovers never
    // cast a dark rectangular shadow over the map.
    boxShadow: "0 8px 24px rgba(36, 0, 71, 0.16)",
  },
  card: {
    minWidth: 148,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.08)",
    overflow: "hidden",
  },
  option: {
    height: ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  optionDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(36, 0, 71, 0.08)",
  },
  optionSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  optionPressed: {
    opacity: 0.72,
  },
  label: {
    flex: 1,
    fontSize: 14,
  },
  labelIdle: {
    fontWeight: "500",
    color: GLASS_INK,
  },
  labelSelected: {
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  check: {
    width: 16,
  },
  checkSpacer: {
    width: 16,
  },
});
