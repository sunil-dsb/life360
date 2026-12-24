import React from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { normalizeCircleIcon } from "@/features/circles/constants/circleIcons";
import type { CircleSharingOption } from "@/features/locations/services/circleSharingPolicy";
import { GlassSheet } from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";

interface CircleSharingSheetProps {
  visible: boolean;
  circles: CircleSharingOption[];
  busyCircleId: string | null;
  masterPaused: boolean;
  pendingCircleIds: ReadonlySet<string>;
  onToggleCircle: (circle: CircleSharingOption, enabled: boolean) => void;
  onSelectAll: () => void;
  onClose: () => void;
}

export function CircleSharingSheet({
  visible,
  circles,
  busyCircleId,
  masterPaused,
  pendingCircleIds,
  onToggleCircle,
  onSelectAll,
  onClose,
}: CircleSharingSheetProps) {
  const enabledCount = circles.filter((c) => c.locationSharingEnabled).length;
  const showSelectAll = circles.length > 1 && enabledCount < circles.length;
  const isAnyBusy = busyCircleId !== null;

  return (
    <GlassSheet visible={visible} onClose={onClose} surface="solid">
      <View style={styles.sheetBody}>
        <View style={styles.headerRow}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>Share location with</Text>
            <Text style={styles.subtitle}>
              Choose which circles see your live pin, place alerts, low battery alerts, and history.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close share with circles"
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
              Master sharing is paused. These selections apply when you turn sharing back on.
            </Text>
          </View>
        )}

        {showSelectAll && (
          <View style={styles.actionRow}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Select all circles"
              disabled={isAnyBusy}
              style={styles.selectAllPill}
              activeOpacity={0.75}
              onPress={onSelectAll}
            >
              <Ionicons name="checkmark-done-outline" size={15} color={GLASS_PURPLE} />
              <Text style={styles.selectAllText}>Select all</Text>
            </TouchableOpacity>
          </View>
        )}

        {circles.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="people-outline" size={28} color={GLASS_INK_MUTED} />
            <Text style={styles.emptyText}>Join or create a circle to manage sharing.</Text>
          </View>
        ) : (
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {circles.map((circle, index) => {
              const iconName = normalizeCircleIcon(circle.icon);
              const isBusy = busyCircleId === circle.circleId;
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
                        {isPending
                          ? `${memberLabel} · Waiting to sync`
                          : circle.locationSharingEnabled
                            ? `${memberLabel} · Sharing on`
                            : `${memberLabel} · Hidden`}
                      </Text>
                    </View>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={GLASS_PURPLE} />
                    ) : (
                      <Switch
                        value={circle.locationSharingEnabled}
                        onValueChange={(next) => onToggleCircle(circle, next)}
                        disabled={isAnyBusy}
                        trackColor={{
                          false: "rgba(26, 26, 30, 0.25)",
                          true: GLASS_PURPLE,
                        }}
                        thumbColor="#FFFFFF"
                        accessibilityLabel={`Share location with ${circle.name}`}
                      />
                    )}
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
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  sheetBody: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 20,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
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
    width: 32,
    height: 32,
    borderRadius: 16,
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
  actionRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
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
    maxHeight: 320,
    borderRadius: 16,
    backgroundColor: "rgba(26, 26, 30, 0.03)",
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
