import {
  AppState,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton } from "@/shared/components";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

import {
  getBackgroundLocationStatus,
  getForegroundLocationStatus,
  getNotificationStatus,
  isDndAccessRequired,
  requestBackgroundLocation,
  requestBackgroundLocationOrSettings,
  requestBatteryOptimizationExemption,
  requestDndAccessViaSettings,
  requestForegroundLocation,
  requestForegroundLocationOrSettings,
  requestNotifications,
  requestNotificationsOrSettings,
  type PermissionState,
} from "../services/permissions";

type PermissionKey =
  | "locationForeground"
  | "locationBackground"
  | "notifications"
  | "batteryOptimization"
  | "dndAccess";

type PermissionChecklistSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Latest permission snapshot from the map (refreshed when actions/return). */
  state: PermissionState | null;
  /** Refresh parent permission state; resolves true when nothing is missing. */
  onPermissionsChanged?: () => Promise<boolean> | boolean;
  onAllGranted: () => void;
};

type PermissionRow = {
  key: PermissionKey;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  granted: boolean;
  /** Row can't be actioned until another permission is granted first. */
  blocked: boolean;
};

function buildRows(
  state: PermissionState | null,
  needsSettings: Record<string, boolean>
): PermissionRow[] {
  const fgGranted = state?.locationForeground === "granted";
  const bgGranted = state?.locationBackground === "granted";
  const notificationsGranted = state?.notifications === "granted";
  const batteryExempt = state?.batteryOptimization === "exempt";
  const dndGranted = state?.dndAccess !== false;

  const rows: PermissionRow[] = [
    {
      key: "locationForeground",
      title: "Location access",
      subtitle: fgGranted
        ? "SafeCordon can see your position on the map."
        : needsSettings.locationForeground
          ? "Turned off. Open Settings and allow location access."
          : "Needed to show you and your circle on the map.",
      icon: "location-outline",
      granted: fgGranted,
      blocked: false,
    },
    {
      key: "locationBackground",
      title: "Background location",
      subtitle: bgGranted
        ? "Shares your location while the app is closed."
        : !fgGranted
          ? "Turn on Location access first."
          : needsSettings.locationBackground
            ? "Turned off. Open Settings and allow all the time."
            : "Needed to share location when the app is closed.",
      icon: "navigate-outline",
      granted: bgGranted,
      blocked: !fgGranted,
    },
    {
      key: "notifications",
      title: "Notifications",
      subtitle: notificationsGranted
        ? "Alerts can reach this device."
        : needsSettings.notifications
          ? "Turned off. Open Settings and allow notifications."
          : "Needed for SOS and place alerts.",
      icon: "notifications-outline",
      granted: notificationsGranted,
      blocked: false,
    },
  ];

  if (Platform.OS === "android") {
    rows.push({
      key: "batteryOptimization",
      title: "Battery optimization",
      subtitle: batteryExempt
        ? "SafeCordon is exempt from battery optimization."
        : "Needed so Android doesn't pause background location.",
      icon: "battery-charging-outline",
      granted: batteryExempt,
      blocked: false,
    });
    if (isDndAccessRequired()) {
      rows.push({
        key: "dndAccess",
        title: "SOS alarm access",
        subtitle: dndGranted
          ? "SOS alarms can ring even when Do Not Disturb is on."
          : "Allows SOS alarms to ring while Do Not Disturb is on.",
        icon: "volume-high-outline",
        granted: dndGranted,
        blocked: false,
      });
    }
  }

  return rows;
}

function actionLabelFor(
  row: PermissionRow,
  needsSettings: Record<string, boolean>
): string {
  if (row.key === "batteryOptimization") return "Exempt";
  if (row.key === "dndAccess") return "Open Settings";
  return needsSettings[row.key] ? "Open Settings" : "Allow";
}

/**
 * Modal listing every permission with its current on/off status and a single
 * action per missing item. Opened from the map's permission pill, the
 * foreground location prompt, or the recenter button.
 */
export function PermissionChecklistSheet({
  visible,
  onClose,
  state,
  onPermissionsChanged,
  onAllGranted,
}: PermissionChecklistSheetProps) {
  const [needsSettings, setNeedsSettings] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<PermissionKey | null>(null);

  const refreshActionability = useCallback(async () => {
    const [fg, bg, notifications] = await Promise.all([
      getForegroundLocationStatus().catch(() => null),
      getBackgroundLocationStatus().catch(() => null),
      getNotificationStatus().catch(() => null),
    ]);

    setNeedsSettings((previous) => {
      const next: Record<string, boolean> = { ...previous };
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
      return next;
    });
  }, []);

  // Re-read each permission when the sheet opens so a permanently denied
  // permission shows Open Settings instead of an Allow button that Android
  // will silently ignore, and the status list is current.
  useEffect(() => {
    if (!visible) return undefined;
    const timer = setTimeout(() => {
      void onPermissionsChanged?.();
      void refreshActionability();
    }, 0);
    return () => clearTimeout(timer);
  }, [onPermissionsChanged, refreshActionability, visible]);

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

  const rows = useMemo(
    () => buildRows(state, needsSettings),
    [needsSettings, state]
  );
  const missingCount = rows.filter((row) => !row.granted).length;

  const handleAction = useCallback(
    async (key: PermissionKey) => {
      if (busyKey) return;
      setBusyKey(key);

      try {
        if (key === "batteryOptimization") {
          // Direct "Let app always run in background?" system dialog; the
          // service falls back to the system list only if the dialog can't open.
          await requestBatteryOptimizationExemption();
        } else if (key === "dndAccess") {
          await requestDndAccessViaSettings();
        } else {
          let outcome:
            | { granted?: boolean; status?: string; canAskAgain?: boolean }
            | null = null;
          if (needsSettings[key]) {
            // Permanently denied: Android 17+ opens the OS permission page
            // directly on re-request; older Android silently denies, and the
            // helper falls back to the matching system settings page.
            switch (key) {
              case "locationForeground":
                outcome = await requestForegroundLocationOrSettings();
                break;
              case "locationBackground":
                outcome = await requestBackgroundLocationOrSettings();
                break;
              case "notifications":
                outcome = await requestNotificationsOrSettings();
                break;
            }
          } else {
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
            }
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
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>Permissions</Text>
            <Text style={styles.headerSubtitle}>
              {missingCount > 0
                ? `${missingCount} permission${missingCount === 1 ? " is" : "s are"} off. Turn ${missingCount === 1 ? "it" : "them"} on below.`
                : "All permissions are on."}
            </Text>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
          >
            {rows.map((row) => {
              const opensSettings =
                row.key === "dndAccess" || needsSettings[row.key] === true;
              const actionLabel = actionLabelFor(row, needsSettings);
              const showAction = !row.granted && !row.blocked;
              return (
                <View key={row.key} style={styles.card}>
                  <View style={styles.itemHeader}>
                    <View style={styles.itemIcon}>
                      <Ionicons
                        name={row.icon}
                        size={20}
                        color={GLASS_PURPLE}
                      />
                    </View>
                    <View style={styles.itemText}>
                      <View style={styles.itemTitleRow}>
                        <Text style={styles.itemTitle}>{row.title}</Text>
                        <View
                          style={[
                            styles.statusBadge,
                            {
                              backgroundColor: row.granted
                                ? "rgba(16, 185, 129, 0.12)"
                                : "rgba(239, 68, 68, 0.12)",
                            },
                          ]}
                        >
                          <Ionicons
                            name={
                              row.granted
                                ? "checkmark-circle"
                                : "close-circle"
                            }
                            size={14}
                            color={row.granted ? GLASS_GREEN : GLASS_RED}
                          />
                          <Text
                            style={[
                              styles.statusText,
                              {
                                color: row.granted
                                  ? GLASS_GREEN
                                  : GLASS_RED,
                              },
                            ]}
                          >
                            {row.granted ? "On" : "Off"}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.itemSubtitle}>{row.subtitle}</Text>
                    </View>
                  </View>
                  {showAction ? (
                    <GlassButton
                      variant="primary"
                      height={40}
                      onPress={() => void handleAction(row.key)}
                      loading={busyKey === row.key}
                      disabled={busyKey !== null && busyKey !== row.key}
                      accessibilityLabel={
                        row.key === "batteryOptimization"
                          ? "Exempt from battery optimization"
                          : opensSettings
                            ? `Open settings for ${row.title}`
                            : `Allow ${row.title}`
                      }
                    >
                      {actionLabel}
                    </GlassButton>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>
          <View style={styles.footer}>
            <GlassButton
              variant="secondary"
              onPress={onClose}
              accessibilityLabel="Close"
            >
              Close
            </GlassButton>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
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
  },
  headerRow: {
    gap: 6,
    paddingHorizontal: 24,
    paddingTop: 24,
    marginBottom: 14,
  },
  scroll: {
    flexShrink: 1,
  },
  list: {
    gap: 10,
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  card: {
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(124, 58, 237, 0.10)",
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
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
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
  itemTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  itemTitle: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  statusBadge: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "700",
  },
  itemSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  footer: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 24,
  },
});
