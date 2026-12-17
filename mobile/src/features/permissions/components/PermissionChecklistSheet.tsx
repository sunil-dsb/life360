import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import React, { useCallback } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

import {
  openAppSettings,
  openBatteryOptimizationSettings,
  requestBackgroundLocation,
  requestForegroundLocation,
  requestNotifications,
} from "../services/permissions";

type PermissionChecklistSheetProps = {
  visible: boolean;
  onClose: () => void;
  missingKeys: string[];
  onAllGranted: () => void;
};

/**
 * Sheet listing each missing permission with its own Allow / Open settings
 * action. Opened from the reminder banner.
 */
export function PermissionChecklistSheet({
  visible,
  onClose,
  missingKeys,
  onAllGranted,
}: PermissionChecklistSheetProps) {
  const handleAction = useCallback(
    async (key: string) => {
      switch (key) {
        case "locationForeground":
          await requestForegroundLocation();
          break;
        case "locationBackground":
          await requestBackgroundLocation();
          break;
        case "notifications":
          await requestNotifications();
          break;
        case "batteryOptimization":
          if (Platform.OS === "android") {
            await openBatteryOptimizationSettings();
          } else {
            await openAppSettings();
          }
          break;
        default:
          await openAppSettings();
          break;
      }
    },
    []
  );

  if (!visible) return null;

  const iconMap: Record<string, string> = {
    locationForeground: "location-outline",
    locationBackground: "location-outline",
    notifications: "notifications-outline",
    batteryOptimization: "battery-charging-outline",
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessibilityViewIsModal
        accessibilityRole="none"
      >
        <Pressable
          style={[styles.sheet, { backgroundColor: SCREEN_BACKGROUND }]}
          onPress={() => {
            /* absorb taps on the card so they don't dismiss */
          }}
        >
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.headerRow}>
              <Text style={styles.headerTitle}>Fix permissions</Text>
              <Text style={styles.headerSubtitle}>
                Tap each item below to allow it.
              </Text>
            </View>
            <View style={styles.list}>
              {missingKeys.map((key) => (
                <View key={key} style={styles.item}>
                  <View style={styles.itemIcon}>
                    <Ionicons
                      name={(iconMap[key] ?? "settings-outline") as any}
                      size={20}
                      color={GLASS_PURPLE}
                    />
                  </View>
                  <View style={styles.itemText}>
                    <Text style={styles.itemTitle}>{titleFor(key)}</Text>
                    <Text style={styles.itemSubtitle}>{subtitleFor(key)}</Text>
                  </View>
                  <GlassButton
                    variant="primary"
                    fullWidth={false}
                    onPress={() => void handleAction(key)}
                    accessibilityLabel={`Allow ${titleFor(key)}`}
                  >
                    Allow
                  </GlassButton>
                </View>
              ))}
            </View>
            <View style={styles.footer}>
              <GlassButton
                variant="secondary"
                onPress={onClose}
                accessibilityLabel="Close"
              >
                Close
              </GlassButton>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function titleFor(key: string): string {
  switch (key) {
    case "locationForeground":
      return "Location access";
    case "locationBackground":
      return "Background location";
    case "notifications":
      return "Notifications";
    case "batteryOptimization":
      return "Battery optimization";
    default:
      return key;
  }
}

function subtitleFor(key: string): string {
  switch (key) {
    case "locationForeground":
      return "Needed to see yourself and your circle on the map.";
    case "locationBackground":
      return "Needed to share location when the app is closed.";
    case "notifications":
      return "Needed for SOS and place alerts.";
    case "batteryOptimization":
      return "Needed so Android doesn't stop background location.";
    default:
      return "Open device Settings to change this.";
  }
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "88%",
    borderRadius: 24,
    padding: 24,
  },
  headerRow: {
    gap: 8,
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "700",
    color: GLASS_INK,
  },
  headerSubtitle: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  list: {
    gap: 14,
    marginBottom: 24,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
  },
  itemIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  itemText: {
    flex: 1,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  itemSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  footer: {},
});
