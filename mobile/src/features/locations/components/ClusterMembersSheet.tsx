import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import React from "react";

import { SheetHeader } from "@/shared/components/SheetHeader";
import { GLASS_INK, GLASS_INK_MUTED, GLASS_PURPLE } from "@/shared/theme/glass";
import { sinceLabel, statusLabel } from "@/features/locations/utils/geo";
import type { MemberLocation } from "@/features/locations/types";

type ClusterMembersSheetProps = {
  onClose: () => void;
  /** Members collapsed into the tapped cluster pin. */
  members: MemberLocation[];
  onSelect: (userId: string) => void;
};

/**
 * Picker shown when a cluster pin (5+ co-located members) is tapped.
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
            const status = m.status ?? "idle";
            const metaParts: string[] = [statusLabel(status)];
            if (m.batteryLevel != null) {
              metaParts.push(`${Math.round(m.batteryLevel)}%${m.isCharging ? " · charging" : ""}`);
            }
            if (status !== "offline" && m.lastSeenAt) {
              metaParts.push(`Since ${sinceLabel(m.lastSeenAt)}`);
            }
            return (
              <TouchableOpacity
                key={m.userId}
                style={styles.row}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${m.displayName}, ${metaParts.join(", ")}`}
                onPress={() => onSelect(m.userId)}
              >
                <View style={styles.avatar}>
                  <Text style={styles.avatarText} allowFontScaling={false}>
                    {(m.displayName ?? m.userId ?? "?").charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.info}>
                  <Text style={styles.name} numberOfLines={1}>
                    {m.displayName}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {metaParts.join(" · ")}
                  </Text>
                </View>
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
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "rgba(255,255,255,0.5)",
    borderRadius: 12,
    marginHorizontal: 16,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    backgroundColor: GLASS_PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 15,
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
