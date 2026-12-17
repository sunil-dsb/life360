import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";

import { GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";
import { CIRCLE_ICON_PRESETS, type CircleIcon } from "../constants/circleIcons";

type CircleIconPickerProps = {
  value: CircleIcon;
  onSelect: (icon: CircleIcon) => void;
  disabled?: boolean;
};

export function CircleIconPicker({ value, onSelect, disabled = false }: CircleIconPickerProps) {
  return (
    <View style={styles.grid}>
      {CIRCLE_ICON_PRESETS.map((preset) => {
        const selected = preset.key === value;
        return (
          <TouchableOpacity
            key={preset.key}
            style={[styles.item, selected && styles.itemSelected]}
            onPress={() => onSelect(preset.key)}
            disabled={disabled}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Select ${preset.label} icon`}
            accessibilityState={{ selected, disabled }}
          >
            <Ionicons
              name={preset.key}
              size={20}
              color={selected ? GLASS_PURPLE : GLASS_INK_MUTED}
            />
          </TouchableOpacity>
        );
      })}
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
