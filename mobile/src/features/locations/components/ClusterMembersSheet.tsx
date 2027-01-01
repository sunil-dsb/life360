import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { SheetHeader } from "@/shared/components/SheetHeader";
import { ProfileAvatar } from "@/features/settings/components/ProfileAvatar";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";
import { sinceLabel, statusLabel } from "@/features/locations/utils/geo";
import { describeTrackingStatus } from "@/features/locations/utils/trackingStatus";
import type { MemberLocation } from "@/features/locations/types";

type ClusterMembersSheetProps = {
  onClose: () => void;
  /** Members collapsed into the tapped group pin. */
  members: MemberLocation[];
  onSelect: (userId: string) => void;
};

/**
 * Picker shown when a grouped member pin (2+ co-located members) is tapped.
 * Selecting a row opens that member's normal detail sheet.
 */
export function ClusterMembersSheet({ onClose, members, onSelect }: ClusterMembersSheetProps) {
  return (
    <View>
      <SheetHeader
        leadingIcon="people-outline"
        leadingColor={GLASS_PURPLE}
        title={`${members.length} members here`}
        onClose={onClose}
      />
      {members.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No members here anymore</Text>
        </View>
      ) : (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {members.map((m) => {
            const paused = m.sharingPaused === true;
            const status = m.status ?? "idle";
            const trackingCopy = describeTrackingStatus(
              m.trackingStatus,
              m.trackingReason
            );
            const metaParts: string[] = [];
            if (paused) {
              metaParts.push("Sharing paused");
              if (m.lastSeenAt) metaParts.push(`Last seen ${sinceLabel(m.lastSeenAt)}`);
            } else if (trackingCopy) {
              metaParts.push(trackingCopy.title);
              if (m.lastSeenAt) metaParts.push(`Last seen ${sinceLabel(m.lastSeenAt)}`);
            } else {
              metaParts.push(statusLabel(status));
              if (status !== "offline" && m.lastSeenAt) {
                metaParts.push(`Since ${sinceLabel(m.lastSeenAt)}`);
              }
            }
            if (!paused && m.batterySharingPaused) {
              metaParts.push("Battery paused");
            } else if (m.batteryLevel != null) {
              metaParts.push(`${Math.round(m.batteryLevel)}%${m.isCharging ? " · charging" : ""}`);
            }
            if (!paused && m.speedSharingPaused) {
              metaParts.push("Speed paused");
            }
            return (
              <TouchableOpacity
                key={m.userId}
                style={styles.row}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`${m.displayName}, ${metaParts.join(", ")}`}
                onPress={() => onSelect(m.userId)}
              >
                <View style={styles.avatarRing}>
                  <ProfileAvatar uri={m.avatarUrl} name={m.displayName} size={40} />
                </View>
                <View style={styles.info}>
                  <Text style={styles.name} numberOfLines={1}>
                    {m.displayName}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {metaParts.join(" · ")}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingVertical: 8,
  },
  listContent: {
    paddingVertical: 8,
    gap: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "rgba(255,255,255,0.68)",
    borderRadius: 14,
    marginHorizontal: 16,
  },
  avatarRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  info: {
    flex: 1,
    marginLeft: 12,
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  meta: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  empty: {
    alignItems: "center",
    paddingVertical: 40,
  },
  emptyText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
});

ClusterMembersSheet.displayName = "ClusterMembersSheet";
