import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, Text } from "react-native";

import { PressScale } from "@/shared/components";
import { GLASS_PURPLE } from "@/shared/theme/glass";

type ScanQrButtonProps = {
  onPress: () => void;
  disabled?: boolean;
  reduceMotion?: boolean;
  accessibilityLabel?: string;
};

/**
 * Compact "Scan QR" action meant to sit inside the invite-code field's
 * trailing slot, so typing a code and scanning a QR read as two ways to
 * provide the same invite.
 */
export function ScanQrButton({
  onPress,
  disabled = false,
  reduceMotion = false,
  accessibilityLabel = "Scan invite QR code",
}: ScanQrButtonProps) {
  return (
    <PressScale
      style={[styles.button, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      reduceMotion={reduceMotion}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      pressedScale={0.94}
    >
      <Ionicons name="qr-code-outline" size={18} color={GLASS_PURPLE} />
      <Text style={styles.label}>Scan QR</Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  disabled: {
    opacity: 0.5,
  },
  label: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
    letterSpacing: 0.1,
  },
});
