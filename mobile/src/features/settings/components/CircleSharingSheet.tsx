import React from "react";
import {
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { normalizeCircleIcon } from "@/features/circles/constants/circleIcons";
import type { CircleSharingOption } from "@/features/locations/services/circleSharingPolicy";
import { ModalSheet } from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";

interface CircleSharingSheetProps {
  visible: boolean;
  circles: CircleSharingOption[];
  masterPaused: boolean;
  retryingSync: boolean;
  masterSyncPending: boolean;
  syncError: string | null;
  isOffline: boolean;
  pendingCircleIds: ReadonlySet<string>;
  onToggleMaster: (share: boolean) => void;
  onToggleCircle: (circle: CircleSharingOption, enabled: boolean) => void;
  onSelectAll: () => void;
  onRetrySync: () => void;
  onClose: () => void;
}

export function CircleSharingSheet({
  visible,
  circles,
  masterPaused,
  retryingSync,
  masterSyncPending,
  syncError,
  isOffline,
  pendingCircleIds,
  onToggleMaster,
  onToggleCircle,
  onSelectAll,
  onRetrySync,
  onClose,
}: CircleSharingSheetProps) {
  const insets = useSafeAreaInsets();
  const enabledCount = circles.filter((c) => c.locationSharingEnabled).length;
  const showSelectAll =
    !masterPaused && circles.length > 1 && enabledCount < circles.length;
  const hasSyncPending = masterSyncPending || pendingCircleIds.size > 0;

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
            <Text style={styles.title}>Location sharing</Text>
            <Text style={styles.subtitle}>
              Pause sharing everywhere or choose which circles see your live pin, place alerts, and history.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close location sharing"
            hitSlop={10}
            style={styles.closeBtn}
            onPress={onClose}
          >
            <Ionicons name="close" size={20} color={GLASS_INK} />
          </TouchableOpacity>
        </View>

        <View style={styles.masterCard}>
          <View
            style={[
              styles.iconTile,
              masterPaused && styles.iconTileMuted,
            ]}
          >
            <Ionicons
              name={masterPaused ? "location-outline" : "location"}
              size={20}
              color={masterPaused ? GLASS_INK_MUTED : GLASS_PURPLE}
            />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.rowTitle}>Share my location</Text>
            <Text style={styles.rowSub} numberOfLines={2}>
              {masterPaused
                ? "Paused on this device for all circles"
                : "On for the circles selected below"}
            </Text>
          </View>
          <Switch
            value={!masterPaused}
            onValueChange={onToggleMaster}
            trackColor={{
              false: "rgba(26, 26, 30, 0.25)",
              true: GLASS_PURPLE,
            }}
            thumbColor="#FFFFFF"
            accessibilityLabel="Share my location"
          />
        </View>

        {hasSyncPending ? (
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
              accessibilityLabel="Retry syncing location sharing settings"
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

        {masterPaused && (
          <View style={styles.masterBanner}>
            <Ionicons name="pause-circle-outline" size={16} color="#92400E" />
            <Text style={styles.masterBannerText}>
              These selections are saved and apply when you turn sharing back on.
            </Text>
          </View>
        )}

        <View style={styles.listHeader}>
          <Text style={styles.listLabel}>CIRCLES</Text>
          {showSelectAll ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Select all circles"
              style={styles.selectAllPill}
              activeOpacity={0.75}
              onPress={onSelectAll}
            >
              <Ionicons name="checkmark-done-outline" size={15} color={GLASS_PURPLE} />
              <Text style={styles.selectAllText}>Select all</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {circles.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="people-outline" size={28} color={GLASS_INK_MUTED} />
            <Text style={styles.emptyText}>Join or create a circle to manage sharing.</Text>
          </View>
        ) : (
          <ScrollView
            style={[styles.list, masterPaused && styles.listDisabled]}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {circles.map((circle, index) => {
              const iconName = normalizeCircleIcon(circle.icon);
              const isPending = pendingCircleIds.has(circle.circleId);
              const memberLabel =
                circle.memberCount === 1
                  ? "1 member"
                  : `${circle.memberCount} members`;

              return (
                <View key={circle.circleId}>
                  {index > 0 && <View style={styles.divider} />}
                  <View style={styles.row}>
                    <View
                      style={[
                        styles.iconTile,
                        !circle.locationSharingEnabled && styles.iconTileMuted,
                      ]}
                    >
                      <Ionicons
                        name={iconName}
                        size={19}
                        color={circle.locationSharingEnabled ? GLASS_PURPLE : GLASS_INK_MUTED}
                      />
                    </View>
                    <View style={styles.rowTextWrap}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {circle.name}
                      </Text>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {isOffline && isPending
                          ? `${memberLabel} · Saved offline`
                          : circle.locationSharingEnabled
                            ? `${memberLabel} · Sharing on`
                            : `${memberLabel} · Hidden`}
                      </Text>
                    </View>
                    <Switch
                      value={circle.locationSharingEnabled}
                      onValueChange={(next) => onToggleCircle(circle, next)}
                      trackColor={{
                        false: "rgba(26, 26, 30, 0.25)",
                        true: GLASS_PURPLE,
                      }}
                      thumbColor="#FFFFFF"
                      accessibilityLabel={`Share location with ${circle.name}`}
                    />
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}

        <View style={styles.noteBox}>
          <Ionicons name="information-circle-outline" size={16} color={GLASS_INK_MUTED} />
          <Text style={styles.noteText}>
            {circles.length > 1
              ? "If someone is in both a shared circle and a paused circle, they can still see you in the shared circle. Emergency SOS always shares your location with the circle you alert."
              : "Emergency SOS always shares your location with the circle you alert."}
          </Text>
        </View>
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
  masterCard: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: "#F5F2FC",
    borderWidth: 1,
    borderColor: "rgba(124, 58, 237, 0.14)",
    gap: 12,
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
  listHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
    marginTop: 2,
  },
  listLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    color: GLASS_INK_MUTED,
  },
  selectAllPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  selectAllText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  emptyWrap: {
    alignItems: "center",
    paddingVertical: 28,
    gap: 8,
  },
  emptyText: {
    fontSize: 13.5,
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  list: {
    maxHeight: 280,
    borderRadius: 16,
    backgroundColor: "rgba(26, 26, 30, 0.03)",
  },
  listDisabled: {
    opacity: 0.6,
  },
  listContent: {
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(26, 26, 30, 0.10)",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    gap: 12,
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
    color: GLASS_INK_MUTED,
  },
  noteBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 4,
    paddingTop: 2,
  },
  noteText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16.5,
    color: GLASS_INK_MUTED,
  },
});
