import { Text, TouchableOpacity, View } from "react-native";
import React from "react";

import { GlassIconButton } from "@/shared/components/GlassIconButton";
import { SheetHeader } from "@/shared/components/SheetHeader";
import { GLASS_PURPLE, GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getDeviceId } from "@/lib/db";

type MembersSheetProps = {
  onClose: () => void;
  onMemberFocus?: (deviceId: string) => void;
};

export function MembersSheet({ onClose, onMemberFocus }: MembersSheetProps) {
  const { members } = useLocationStore();
  const [myDeviceId, setMyDeviceId] = React.useState<string | null>(null);

  React.useEffect(() => {
    (async () => {
      try {
        const id = await getDeviceId();
        setMyDeviceId(id);
      } catch (e) {
        console.warn("getDeviceId failed:", e instanceof Error ? e.message : e);
      }
    })();
  }, []);

  const membersArray = Object.values(members).filter(Boolean) as {
    deviceId: string;
    displayName: string;
    lat: number;
    lng: number;
    batteryLevel: number | null;
    isCharging: boolean;
    lastSeenAt: string;
  }[];

  const handleRowPress = (deviceId: string) => {
    void onMemberFocus?.(deviceId);
  };

  return (
    <View style={styles.container}>
      <SheetHeader
        leadingIcon="people-outline"
        leadingColor={GLASS_PURPLE}
        title="Circle"
        onClose={onClose}
      />

      <View style={styles.list}>
        {membersArray.map((m) => (
          <TouchableOpacity
            key={m.deviceId}
            style={[styles.row, m.deviceId === myDeviceId && styles.rowMine]}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Center map on ${m.displayName}`}
            onPress={() => handleRowPress(m.deviceId)}
          >
            <View style={styles.avatarWrap}>
              <View style={[styles.avatar, { backgroundColor: GLASS_PURPLE }]}>
                <Text style={styles.avatarText}>{m.displayName.charAt(0).toUpperCase()}</Text>
              </View>
            </View>
            <View style={styles.info}>
              <Text style={[styles.name, m.deviceId === myDeviceId && styles.nameMine]}>
                {m.displayName}
                {m.deviceId === myDeviceId && "  (you)"}
              </Text>
              <Text style={styles.meta}>
                {m.batteryLevel != null ? `${Math.round(m.batteryLevel)}%` : "—%"}
                {m.isCharging ? "  •  charging" : ""}
              </Text>
            </View>
            <GlassIconButton
              icon="locate-outline"
              size={18}
              tint={GLASS_INK_MUTED}
              buttonSize={44}
              wash="none"
              accessibilityLabel={`Center map on ${m.displayName}`}
              onPress={() => handleRowPress(m.deviceId)}
            />
          </TouchableOpacity>
        ))}
        {membersArray.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No members online</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles: Record<string, any> = {
  container: {},
  list: {
    paddingVertical: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  rowMine: {
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  avatarWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
  },
  avatarText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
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
  nameMine: {
    color: GLASS_PURPLE,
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
};
