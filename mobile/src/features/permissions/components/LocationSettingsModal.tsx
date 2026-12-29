import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

export type LocationBlockReason = "services" | "permission" | "background";

type LocationSettingsModalProps = {
  visible: boolean;
  /**
   * Why location is blocked:
   * - "services": device Location / Location Accuracy is off.
   * - "permission": this app's foreground location permission was revoked.
   * - "background": background ("Allow all the time") location was revoked.
   */
  reason?: LocationBlockReason;
  /** Primary action for the current reason (system dialog or re-request). */
  onTurnOn: () => Promise<void> | void;
  /** Secondary action: the settings page that can fix the current reason. */
  onOpenSettings: () => Promise<void> | void;
};

const REASON_CONTENT: Record<
  LocationBlockReason,
  {
    title: string;
    body: string;
    rows: { icon: keyof typeof Ionicons.glyphMap; text: string }[];
    primaryLabel: string;
    primaryAccessibilityLabel: string;
  }
> = {
  services: {
    title: "Location access needed",
    body: "SafeCordon needs device location with Location Accuracy turned on to show you on the map and share your live location with your circle.",
    rows: [
      { icon: "location-outline", text: "Device location must be on" },
      { icon: "locate-outline", text: "Location Accuracy must be enabled" },
    ],
    primaryLabel: "Turn on",
    primaryAccessibilityLabel: "Turn on location",
  },
  permission: {
    title: "Location access needed",
    body: "SafeCordon needs location permission for this app to show you on the map and share your live location with your circle.",
    rows: [
      { icon: "location-outline", text: "Location access for SafeCordon must be allowed" },
    ],
    primaryLabel: "Allow location",
    primaryAccessibilityLabel: "Allow location permission",
  },
  background: {
    title: "Background location needed",
    body: "SafeCordon needs background location to keep sharing your live location with your circle while the app is closed.",
    rows: [
      {
        icon: "navigate-outline",
        text: "Background location must be set to “Allow all the time”",
      },
    ],
    primaryLabel: "Allow background location",
    primaryAccessibilityLabel: "Allow background location permission",
  },
};

/**
 * Blocking modal shown when location cannot be used: device Location /
 * Location Accuracy is off, this app's foreground permission was revoked,
 * or background ("Allow all the time") location was revoked.
 */
export function LocationSettingsModal({
  visible,
  reason = "services",
  onTurnOn,
  onOpenSettings,
}: LocationSettingsModalProps) {
  const content = REASON_CONTENT[reason];
  const [busy, setBusy] = useState<"turnOn" | "settings" | null>(null);

  const handleTurnOn = useCallback(async () => {
    if (busy) return;
    setBusy("turnOn");
    try {
      await onTurnOn();
    } finally {
      setBusy(null);
    }
  }, [busy, onTurnOn]);

  const handleOpenSettings = useCallback(async () => {
    if (busy) return;
    setBusy("settings");
    try {
      await onOpenSettings();
    } finally {
      setBusy(null);
    }
  }, [busy, onOpenSettings]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        /* Required: the modal cannot be dismissed until location is enabled. */
      }}
    >
      <View style={styles.backdrop} accessibilityViewIsModal>
        <View style={[styles.sheet, { backgroundColor: SCREEN_BACKGROUND }]}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.header}>
              <View style={styles.iconChip}>
                <Ionicons
                  name="location-outline"
                  size={24}
                  color={GLASS_PURPLE}
                />
              </View>
              <Text style={styles.title}>{content.title}</Text>
            </View>
            <Text style={styles.body}>{content.body}</Text>
            <View style={styles.rows}>
              {content.rows.map((row) => (
                <View key={row.text} style={styles.row}>
                  <Ionicons name={row.icon} size={18} color={GLASS_PURPLE} />
                  <Text style={styles.rowText}>{row.text}</Text>
                </View>
              ))}
            </View>
            <View style={styles.buttons}>
              <GlassButton
                variant="primary"
                onPress={() => void handleTurnOn()}
                loading={busy === "turnOn"}
                disabled={busy !== null && busy !== "turnOn"}
                accessibilityLabel={content.primaryAccessibilityLabel}
              >
                {content.primaryLabel}
              </GlassButton>
              <GlassButton
                variant="secondary"
                onPress={() => void handleOpenSettings()}
                loading={busy === "settings"}
                disabled={busy !== null && busy !== "settings"}
                accessibilityLabel="Open location settings"
              >
                Open Settings
              </GlassButton>
            </View>
          </ScrollView>
        </View>
      </View>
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
  // Padding lives on the scroll content (inside the ScrollView viewport), not
  // on the sheet outside it, so the buttons' halo shadow has room to fade
  // instead of being clipped flush at the viewport edges.
  scrollContent: {
    padding: 24,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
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
    flex: 1,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    marginBottom: 16,
  },
  rows: {
    gap: 12,
    marginBottom: 24,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rowText: {
    flex: 1,
    fontSize: 14,
    color: GLASS_INK,
  },
  buttons: {
    gap: 12,
    marginTop: 8,
  },
});
