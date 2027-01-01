import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RADIUS_MD,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

type PermissionReminderBannerProps = {
  missingCount: number;
  reasons: string[];
  onPress: () => void;
  onDismiss: () => void;
};

/**
 * Persistent banner shown on the map when a critical permission is off.
 * Tapping it opens the permission checklist sheet.
 */
export function PermissionReminderBanner({
  missingCount,
  reasons,
  onPress,
  onDismiss,
}: PermissionReminderBannerProps) {
  return (
    <TouchableOpacity
      style={styles.banner}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityLabel="Permission reminder"
      accessibilityRole="button"
    >
      <View style={styles.iconWrapper}>
        <Ionicons name="alert-circle-outline" size={18} color={GLASS_PURPLE} />
      </View>
      <View style={styles.textWrapper}>
        <Text style={styles.title}>
          {missingCount === 1
            ? "One permission is off"
            : `${missingCount} permissions are off`}
        </Text>
        <Text style={styles.subtitle}>
          {reasons.join(" · ")}. Tap to fix.
        </Text>
      </View>
      <View style={styles.dismissWrapper}>
        <TouchableOpacity
          style={styles.dismissButton}
          onPress={onDismiss}
          accessibilityLabel="Dismiss reminder"
        >
          <Ionicons name="close-outline" size={16} color={GLASS_INK_MUTED} />
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );
}

const REASONS_BY_PERMISSION: Record<string, string> = {
  locationForeground: "Location access",
  locationBackground: "Background location",
  notifications: "Notifications",
  batteryOptimization: "Battery optimization",
  dndAccess: "SOS alarm (DND access)",
};

export function buildReasons(
  missing: string[]
): string[] {
  return missing.map((key) => REASONS_BY_PERMISSION[key] || key);
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SCREEN_BACKGROUND,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: GLASS_RADIUS_MD,
    marginHorizontal: 16,
    elevation: 0,
    shadowOpacity: 0,
  },
  iconWrapper: {
    marginRight: 10,
  },
  textWrapper: {
    flex: 1,
  },
  title: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  subtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  dismissWrapper: {
    marginLeft: 8,
  },
  dismissButton: {
    padding: 4,
  },
});
