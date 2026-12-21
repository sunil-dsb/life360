import { AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

import {
  getBackgroundLocationStatus,
  getDndAccessStatus,
  getForegroundLocationStatus,
  getNotificationStatus,
  openAppSettings,
  openBatteryOptimizationSettings,
  openDndAccessSettings,
  requestBackgroundLocation,
  requestForegroundLocation,
  requestNotifications,
} from "../services/permissions";

type PermissionChecklistSheetProps = {
  visible: boolean;
  onClose: () => void;
  missingKeys: string[];
  /** Refresh parent permission state; resolves true when nothing is missing. */
  onPermissionsChanged?: () => Promise<boolean> | boolean;
  onAllGranted: () => void;
};

/**
 * Sheet listing each missing permission with its own Allow / Open settings
 * action. Opened from the location prompt, reminder banner, or recenter button.
 */
export function PermissionChecklistSheet({
  visible,
  onClose,
  missingKeys,
  onPermissionsChanged,
  onAllGranted,
}: PermissionChecklistSheetProps) {
  const [needsSettings, setNeedsSettings] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const refreshActionability = useCallback(async () => {
    const [fg, bg, notifications, dnd] = await Promise.all([
      getForegroundLocationStatus().catch(() => null),
      getBackgroundLocationStatus().catch(() => null),
      getNotificationStatus().catch(() => null),
      getDndAccessStatus().catch(() => null),
    ]);

    setNeedsSettings((previous) => {
      const next: Record<string, boolean> = {
        ...previous,
        batteryOptimization: true,
        dndAccess: true,
      };
      if (fg) {
        next.locationForeground = fg.status !== "granted" && !fg.canAskAgain;
      }
      if (bg) {
        next.locationBackground = bg.status !== "granted" && !bg.canAskAgain;
      }
      if (notifications) {
        next.notifications =
          notifications.status !== "granted" && !notifications.canAskAgain;
      }
      if (dnd) {
        next.dndAccess = true;
      }
      return next;
    });
  }, []);

  // Re-read each permission when the sheet opens so a permanently denied
  // location permission shows Open Settings instead of an Allow button that
  // Android will silently ignore.
  useEffect(() => {
    if (!visible) return undefined;
    // Defer so setState isn't called synchronously inside the effect body.
    const timer = setTimeout(() => void refreshActionability(), 0);
    return () => clearTimeout(timer);
  }, [refreshActionability, visible]);

  // Coming back from the system permission dialog or Settings should update
  // the sheet immediately, even when the app never lost screen focus.
  useEffect(() => {
    if (!visible) return undefined;
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") return;
      void (async () => {
        const allGranted = await onPermissionsChanged?.();
        await refreshActionability();
        if (allGranted) onAllGranted();
      })();
    });
    return () => subscription.remove();
  }, [onAllGranted, onPermissionsChanged, refreshActionability, visible]);

  const handleAction = useCallback(
    async (key: string) => {
      if (busyKey) return;
      setBusyKey(key);

      try {
        const openSettingsFor = async () => {
          if (key === "batteryOptimization" && Platform.OS === "android") {
            await openBatteryOptimizationSettings();
          } else if (key === "dndAccess" && Platform.OS === "android") {
            await openDndAccessSettings();
          } else {
            await openAppSettings();
          }
        };

        const opensSettings =
          key === "batteryOptimization" ||
          key === "dndAccess" ||
          needsSettings[key] === true;

        if (opensSettings) {
          await openSettingsFor();
        } else {
          let outcome:
            | { granted?: boolean; status?: string; canAskAgain?: boolean }
            | null = null;
          switch (key) {
            case "locationForeground":
              outcome = await requestForegroundLocation();
              break;
            case "locationBackground":
              outcome = await requestBackgroundLocation();
              break;
            case "notifications":
              outcome = await requestNotifications();
              break;
            default:
              await openAppSettings();
              break;
          }

          const granted =
            outcome != null &&
            (outcome.granted ?? outcome.status === "granted");
          if (outcome && !granted && outcome.canAskAgain === false) {
            setNeedsSettings((previous) => ({ ...previous, [key]: true }));
          }
        }

        const allGranted = await onPermissionsChanged?.();
        await refreshActionability();
        if (allGranted) onAllGranted();
      } catch {
        // Keep the modal truthful if a native request or Settings handoff fails.
        await onPermissionsChanged?.();
        await refreshActionability();
      } finally {
        setBusyKey(null);
      }
    },
    [
      busyKey,
      needsSettings,
      onAllGranted,
      onPermissionsChanged,
      refreshActionability,
    ]
  );

  if (!visible) return null;

  const foregroundMissing = missingKeys.includes("locationForeground");
  const iconMap: Record<string, string> = {
    locationForeground: "location-outline",
    locationBackground: "location-outline",
    notifications: "notifications-outline",
    batteryOptimization: "battery-charging-outline",
    dndAccess: "volume-high-outline",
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
              <Text style={styles.headerTitle}>
                {foregroundMissing
                  ? "Location access needed"
                  : "Fix permissions"}
              </Text>
              <Text style={styles.headerSubtitle}>
                {foregroundMissing
                  ? "Allow location access so you can see yourself on the map and share your location."
                  : "Tap each item below to allow it."}
              </Text>
            </View>
            <View style={styles.list}>
              {missingKeys.map((key) => {
                const opensSettings =
                  key === "batteryOptimization" ||
                  key === "dndAccess" ||
                  needsSettings[key] === true;
                const actionLabel = opensSettings ? "Open Settings" : "Allow";
                return (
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
                      <Text style={styles.itemSubtitle}>
                        {subtitleFor(key, opensSettings)}
                      </Text>
                    </View>
                    <GlassButton
                      variant="primary"
                      fullWidth={false}
                      onPress={() => void handleAction(key)}
                      loading={busyKey === key}
                      disabled={busyKey !== null && busyKey !== key}
                      accessibilityLabel={
                        opensSettings
                          ? `Open settings for ${titleFor(key)}`
                          : `Allow ${titleFor(key)}`
                      }
                    >
                      {actionLabel}
                    </GlassButton>
                  </View>
                );
              })}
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
    case "dndAccess":
      return "SOS alarm access";
    default:
      return key;
  }
}

function subtitleFor(key: string, opensSettings: boolean): string {
  switch (key) {
    case "locationForeground":
      return opensSettings
        ? "Location is off. Open Settings and allow location access."
        : "Needed to see yourself and your circle on the map.";
    case "locationBackground":
      return opensSettings
        ? "Background location is off. Open Settings and allow it."
        : "Needed to share location when the app is closed.";
    case "notifications":
      return opensSettings
        ? "Notifications are off. Open Settings and allow them."
        : "Needed for SOS and place alerts.";
    case "batteryOptimization":
      return "Needed so Android doesn't stop background location.";
    case "dndAccess":
      return "Allows SOS alarms to ring even when Do Not Disturb is on.";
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
