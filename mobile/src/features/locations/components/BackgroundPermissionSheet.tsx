import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GlassButton } from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";

type BackgroundPermissionSheetProps = {
  /** False when Android will no longer show the system permission dialog. */
  canAskAgain: boolean;
  onAllow: () => void;
  onNotNow: () => void;
};

export function BackgroundPermissionSheet({
  canAskAgain,
  onAllow,
  onNotNow,
}: BackgroundPermissionSheetProps) {
  return (
    <View style={styles.container}>
      <View style={styles.iconChip}>
        <Ionicons name="location-outline" size={22} color={GLASS_PURPLE} />
      </View>
      <Text style={styles.title}>Share location even when the app is closed</Text>
      <Text style={styles.body}>
        SafeCordon asks for background location so your circle stays updated and you can
        get arrival alerts at places like Home , even when the app isn’t open.
      </Text>
      <View style={styles.bulletRow}>
        <Ionicons name="checkmark-circle-outline" size={16} color={GLASS_PURPLE} />
        <Text style={styles.bulletText}>Your circle sees you on the map between app opens</Text>
      </View>
      <View style={styles.bulletRow}>
        <Ionicons name="checkmark-circle-outline" size={16} color={GLASS_PURPLE} />
        <Text style={styles.bulletText}>Alerts when family arrive at or leave places</Text>
      </View>
      <View style={styles.bulletRow}>
        <Ionicons name="checkmark-circle-outline" size={16} color={GLASS_PURPLE} />
        <Text style={styles.bulletText}>
          Without it, location only updates while the app is open. You can pause sharing
          anytime in Circle Settings.
        </Text>
      </View>
      <GlassButton variant="primary" onPress={onAllow} accessibilityLabel="Allow background location">
        {canAskAgain ? "Continue" : "Open Settings"}
      </GlassButton>
      <GlassButton variant="secondary" onPress={onNotNow} accessibilityLabel="Not now">
        Not now
      </GlassButton>
    </View>
  );
}

BackgroundPermissionSheet.displayName = "BackgroundPermissionSheet";

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
    gap: 12,
  },
  iconChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
    color: GLASS_INK,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: GLASS_INK,
  },
});
