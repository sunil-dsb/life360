import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useEffect, useMemo } from "react";
import { Animated, StyleSheet, View } from "react-native";

import { PressScale, Reveal } from "@/shared/components";
import { GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";
import { CIRCLE_ICON_PRESETS, type CircleIcon } from "../constants/circleIcons";

type CircleIconPickerProps = {
  value: CircleIcon;
  onSelect: (icon: CircleIcon) => void;
  disabled?: boolean;
  /** Staggered pop-in of the tiles + selection pulse (used by onboarding). */
  animated?: boolean;
  reduceMotion?: boolean;
};

type IconTileProps = {
  preset: (typeof CIRCLE_ICON_PRESETS)[number];
  index: number;
  selected: boolean;
  disabled: boolean;
  animated: boolean;
  reduceMotion: boolean;
  onSelect: (icon: CircleIcon) => void;
};

function IconTile({
  preset,
  index,
  selected,
  disabled,
  animated,
  reduceMotion,
  onSelect,
}: IconTileProps) {
  const scale = useMemo(() => new Animated.Value(1), []);

  useEffect(() => {
    if (!animated || reduceMotion) {
      scale.stopAnimation();
      scale.setValue(1);
      return undefined;
    }
    const animation = Animated.spring(scale, {
      toValue: selected ? 1.08 : 1,
      damping: 13,
      stiffness: 220,
      mass: 0.7,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [animated, reduceMotion, scale, selected]);

  const tile = (
    <PressScale
      style={[styles.item, selected && styles.itemSelected]}
      onPress={() => onSelect(preset.key)}
      disabled={disabled}
      reduceMotion={reduceMotion}
      accessibilityRole="button"
      accessibilityLabel={`Select ${preset.label} icon`}
      accessibilityState={{ selected, disabled }}
    >
      <Ionicons
        name={preset.key}
        size={20}
        color={selected ? GLASS_PURPLE : GLASS_INK_MUTED}
      />
    </PressScale>
  );

  if (!animated) return tile;

  return (
    <Reveal
      delay={Math.min(index * 24, 220)}
      duration={320}
      offsetY={6}
      initialScale={0.86}
      reduceMotion={reduceMotion}
    >
      <Animated.View style={{ transform: [{ scale }] }}>{tile}</Animated.View>
    </Reveal>
  );
}

export function CircleIconPicker({
  value,
  onSelect,
  disabled = false,
  animated = false,
  reduceMotion = false,
}: CircleIconPickerProps) {
  return (
    <View style={styles.grid}>
      {CIRCLE_ICON_PRESETS.map((preset, index) => (
        <IconTile
          key={preset.key}
          preset={preset}
          index={index}
          selected={preset.key === value}
          disabled={disabled}
          animated={animated}
          reduceMotion={reduceMotion}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  item: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(26, 26, 30, 0.05)",
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  itemSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.14)",
    borderColor: GLASS_PURPLE,
  },
});
