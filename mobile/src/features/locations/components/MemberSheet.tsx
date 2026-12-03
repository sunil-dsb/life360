import { StyleSheet, Text, View, TouchableOpacity } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { SheetHeader } from "@/shared/components/SheetHeader";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";
import { formatDuration, sinceLabel } from "@/features/locations/utils/geo";
import type { DevicePresence, MemberLocation } from "@/features/locations/types";

type MemberSheetProps = {
  onClose: () => void;
  member: MemberLocation | null;
  presence: DevicePresence | null;
  address: string | null;
  onMemberFocus?: (deviceId: string) => void;
  onHistory?: () => void;
};

export function MemberSheet({
  onClose,
  member,
  presence,
  address,
  onMemberFocus,
  onHistory,
}: MemberSheetProps) {
  const place = presence?.place;
  const duration = presence?.durationMinutes ?? 0;
  const since = presence?.since ?? member?.lastSeenAt;
  const status = presence?.status ?? member?.status;
  const battery = presence?.batteryLevel ?? member?.batteryLevel ?? null;
  const isCharging = presence?.isCharging ?? member?.isCharging ?? false;

  const statusColor = (): string => {
    switch (status) {
      case "offline": return "#9CA3AF";
      case "idle": return "#F59E0B";
      default: return GLASS_GREEN;
    }
  };

  const placeName = place?.name || address || "Location unavailable";

  return (
    <>
      <SheetHeader onClose={onClose} title={member?.displayName || "Member"} showDragHandle />

      <View style={styles.content}>
        {/* Top status row: dot + "At Home"/status + battery + locate */}
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, { backgroundColor: statusColor() }]} />
          <Text style={styles.statusTitle} numberOfLines={1}>
            {place ? `At ${placeName}` : statusLabel(status ?? "—")}
          </Text>
          <View style={styles.battery}>
            <Ionicons
              name={batteryIconName(battery, isCharging)}
              size={17}
              color={GLASS_INK_MUTED}
            />
            <Text style={styles.batteryText}>
              {battery != null ? `${Math.round(battery)}%` : "—"}
            </Text>
          </View>
          <TouchableOpacity style={styles.focusButton} onPress={() => onMemberFocus?.(member?.deviceId ?? "")}>
            <Ionicons name="navigate-outline" size={20} color={GLASS_PURPLE} />
          </TouchableOpacity>
        </View>

        {/* Dwell / since */}
        <View style={styles.dwellRow}>
          <Text style={styles.dwellLabel}>
            {place ? "Here for" : status === "idle" ? "Idle for" : "Since"}
          </Text>
          <Text style={styles.dwellValue}>
            {place || status === "idle"
              ? formatDuration(duration)
              : since
                ? sinceLabel(since)
                : "—"}
          </Text>
        </View>

        {/* Divider */}
        <View style={styles.divider} />

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity style={styles.actionButton} onPress={onHistory}>
            <View style={styles.actionCircle}>
              <Ionicons name="time-outline" size={22} color={GLASS_INK_MUTED} />
            </View>
            <Text style={styles.actionLabel}>Location history</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionButton}>
            <View style={styles.actionCircle}>
              <Ionicons name="locate-outline" size={22} color={GLASS_INK_MUTED} />
            </View>
            <Text style={styles.actionLabel}>Directions</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionButton}>
            <View style={styles.actionCircle}>
              <Ionicons name="chatbubble-outline" size={22} color={GLASS_INK_MUTED} />
            </View>
            <Text style={styles.actionLabel}>Message</Text>
          </TouchableOpacity>
        </View>
      </View>
    </>
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case "at_place": return "At place";
    case "moving": return "On the move";
    case "idle": return "Idle";
    case "offline": return "Offline";
    default: return "—";
  }
}

function batteryIconName(
  level: number | null,
  charging: boolean
): keyof typeof Ionicons.glyphMap {
  if (charging) return "battery-charging";
  if (level == null) return "battery-dead";
  if (level >= 80) return "battery-full";
  if (level >= 40) return "battery-half";
  return "battery-dead";
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 18,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  statusTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
  },
  battery: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  batteryText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    fontVariant: ["tabular-nums"],
  },
  focusButton: {
    padding: 6,
    marginLeft: 6,
  },
  dwellRow: {
    flexDirection: "row",
    alignItems: "baseline",
  },
  dwellLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  dwellValue: {
    fontSize: 21,
    fontWeight: "800",
    color: GLASS_INK,
    marginLeft: 6,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0,0,0,0.08)",
    marginVertical: 2,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 4,
  },
  actionButton: {
    flex: 1,
    alignItems: "center",
  },
  actionCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.04)",
  },
  actionLabel: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
});

MemberSheet.displayName = "MemberSheet";
