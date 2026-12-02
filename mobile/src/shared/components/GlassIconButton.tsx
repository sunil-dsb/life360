import { Pressable, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { glassButton } from "@/shared/theme/glass";

type GlassIconButtonProps = ViewProps & {
  icon: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  size?: number;
  tint?: string;
  disabled?: boolean;
};

export function GlassIconButton({
  icon,
  onPress,
  size = 22,
  tint = "#3A3A3E",
  disabled,
  style,
  ...props
}: GlassIconButtonProps) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={[{ ...glassButton(), width: 48, height: 48 }, style]}
      {...props}
    >
      <Ionicons name={icon} size={size} color={disabled ? "#9CA3AF" : tint} />
    </Pressable>
  );
}
