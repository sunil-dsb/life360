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

type LocationSettingsModalProps = {
  visible: boolean;
  /** Re-open Android's Location Accuracy dialog. */
  onTurnOn: () => Promise<void> | void;
  /** Open the device's system Location settings page. */
  onOpenSettings: () => Promise<void> | void;
};

/**
 * Shown automatically when the user selects "No, thanks" in Android's
 * Location Accuracy dialog. Explains that Device location and Location
 * Accuracy must be enabled before the map can locate the user.
 */
export function LocationSettingsModal({
  visible,
  onTurnOn,
  onOpenSettings,
}: LocationSettingsModalProps) {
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

  if (!visible) return null;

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
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.header}>
              <View style={styles.iconChip}>
                <Ionicons
                  name="location-outline"
                  size={24}
                  color={GLASS_PURPLE}
                />
              </View>
              <Text style={styles.title}>Location access needed</Text>
            </View>
            <Text style={styles.body}>
              SafeCordon needs device location with Location Accuracy turned on
              to show you on the map and share your live location with your
              circle.
            </Text>
            <View style={styles.rows}>
              <View style={styles.row}>
                <Ionicons
                  name="location-outline"
                  size={18}
                  color={GLASS_PURPLE}
                />
                <Text style={styles.rowText}>Device location must be on</Text>
              </View>
              <View style={styles.row}>
                <Ionicons
                  name="locate-outline"
                  size={18}
                  color={GLASS_PURPLE}
                />
                <Text style={styles.rowText}>
                  Location Accuracy must be enabled
                </Text>
              </View>
            </View>
            <View style={styles.buttons}>
              <GlassButton
                variant="primary"
                onPress={() => void handleTurnOn()}
                loading={busy === "turnOn"}
                disabled={busy !== null && busy !== "turnOn"}
                accessibilityLabel="Turn on location"
              >
                Turn on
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
