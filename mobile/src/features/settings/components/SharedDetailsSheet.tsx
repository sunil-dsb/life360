import React from "react";
import {
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ModalSheet } from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";

interface SharedDetailsSheetProps {
  visible: boolean;
  masterPaused: boolean;
  batteryPaused: boolean;
  speedPaused: boolean;
  retryingSync: boolean;
  syncPending: boolean;
  syncError: string | null;
  isOffline: boolean;
  onToggleBattery: (share: boolean) => void;
  onToggleSpeed: (share: boolean) => void;
  onRetrySync: () => void;
  onClose: () => void;
}

export function SharedDetailsSheet({
  visible,
  masterPaused,
  batteryPaused,
  speedPaused,
  retryingSync,
  syncPending,
  syncError,
  isOffline,
  onToggleBattery,
  onToggleSpeed,
  onRetrySync,
  onClose,
}: SharedDetailsSheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <ModalSheet visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheetBody,
          { paddingBottom: 24 + insets.bottom },
        ]}
      >
        <View style={styles.handleWrap}>
          <View style={styles.handle} />
        </View>
        <View style={styles.headerRow}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>Shared details</Text>
            <Text style={styles.subtitle}>
              Choose which extra device details are visible to your circles.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close shared details"
            hitSlop={10}
            style={styles.closeBtn}
            onPress={onClose}
          >
            <Ionicons name="close" size={20} color={GLASS_INK} />
          </TouchableOpacity>
        </View>

        {masterPaused && (
          <View style={styles.masterBanner}>
            <Ionicons name="pause-circle-outline" size={16} color="#92400E" />
            <Text style={styles.masterBannerText}>
              Location sharing is paused. These choices apply when you turn sharing back on.
            </Text>
          </View>
        )}

        <View style={styles.list}>
          <View style={[styles.row, masterPaused && styles.rowDisabled]}>
            <View
              style={[
                styles.iconTile,
                (masterPaused || batteryPaused) && styles.iconTileMuted,
              ]}
            >
              <Ionicons
                name="battery-half-outline"
                size={19}
                color={masterPaused || batteryPaused ? GLASS_INK_MUTED : GLASS_PURPLE}
              />
            </View>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Battery level</Text>
              <Text style={styles.rowSub}>
                Live percentage, charging state, history battery &amp; low-battery alerts.
              </Text>
            </View>
            <Switch
              value={!batteryPaused}
              onValueChange={onToggleBattery}
              disabled={masterPaused}
              trackColor={{
                false: "rgba(26, 26, 30, 0.25)",
                true: GLASS_PURPLE,
              }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Share battery level"
            />
          </View>

          <View style={styles.divider} />

          <View style={[styles.row, masterPaused && styles.rowDisabled]}>
            <View
              style={[
                styles.iconTile,
                (masterPaused || speedPaused) && styles.iconTileMuted,
              ]}
            >
              <Ionicons
                name="speedometer-outline"
                size={19}
                color={masterPaused || speedPaused ? GLASS_INK_MUTED : GLASS_PURPLE}
              />
            </View>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Speed</Text>
              <Text style={styles.rowSub}>
                Numeric speed in live status and history. Moving &amp; Idle still work.
              </Text>
            </View>
            <Switch
              value={!speedPaused}
              onValueChange={onToggleSpeed}
              disabled={masterPaused}
              trackColor={{
                false: "rgba(26, 26, 30, 0.25)",
                true: GLASS_PURPLE,
              }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Share speed"
            />
          </View>
        </View>

        {syncPending ? (
          isOffline ? (
            <Text style={styles.syncHint}>
              Saved offline. Will sync with your circles when you&apos;re back online.
            </Text>
          ) : (
            <TouchableOpacity
              activeOpacity={0.7}
              disabled={retryingSync}
              onPress={onRetrySync}
              accessibilityRole="button"
              accessibilityLabel="Retry syncing shared details"
            >
              <Text style={styles.syncHint}>
                {retryingSync
                  ? "Syncing…"
                  : "Couldn't sync right now. Tap to retry."}
              </Text>
              {!retryingSync && syncError ? (
                <Text style={styles.syncErrorDetail} numberOfLines={3}>
                  {syncError}
                </Text>
              ) : null}
            </TouchableOpacity>
          )
        ) : null}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  sheetBody: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 12,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 18,
  },
  handleWrap: {
    alignItems: "center",
    paddingBottom: 6,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D8D6DF",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingTop: 2,
    gap: 12,
  },
  headerTextWrap: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(26, 26, 30, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  masterBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(254, 243, 199, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(217, 119, 6, 0.3)",
  },
  masterBannerText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
    color: "#92400E",
  },
  list: {
    borderRadius: 16,
    backgroundColor: "rgba(26, 26, 30, 0.03)",
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    gap: 12,
  },
  rowDisabled: {
    opacity: 0.55,
  },
  iconTile: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  iconTileMuted: {
    backgroundColor: "rgba(26, 26, 30, 0.06)",
  },
  rowTextWrap: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  rowSub: {
    fontSize: 12.5,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(26, 26, 30, 0.10)",
  },
  syncHint: {
    fontSize: 12,
    lineHeight: 16,
    color: GLASS_PURPLE,
    paddingHorizontal: 4,
  },
  syncErrorDetail: {
    fontSize: 11,
    lineHeight: 15,
    color: GLASS_INK_MUTED,
    paddingHorizontal: 4,
    marginTop: 2,
  },
});
