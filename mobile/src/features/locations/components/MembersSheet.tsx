import { Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GlassIconButton } from "@/shared/components/GlassIconButton";
import { GlassSheet } from "@/shared/components/GlassSheet";
import { glassButton, GLASS_PURPLE, GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { getDeviceId } from "@/lib/db";

type MembersSheetProps = {
  visible: boolean;
  onClose: () => void;
};

export function MembersSheet({ visible, onClose }: MembersSheetProps) {
  const { members } = useLocationStore();
  const [myDeviceId, setMyDeviceId] = React.useState<string | null>(null);

  React.useEffect(() => {
    (async () => {
      const id = await getDeviceId();
      setMyDeviceId(id);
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

  const handleFocus = (lng: number, lat: number) => {
    // Handled by parent via onMemberFocus; exposed here for future wiring.
    void lng;
    void lat;
  };

  return (
    <GlassSheet visible={visible} onClose={onClose}>
      <View style={styles.headerRow}>
        <Ionicons name="chatbubbles-outline" size={22} color={GLASS_PURPLE} />
        <Text style={styles.sheetTitle}>Circle</Text>
        <TouchableOpacity
          style={glassButton()}
          onPress={onClose}
        >
          <Ionicons name="close-outline" size={20} color={GLASS_INK} />
        </TouchableOpacity>
      </View>

      <View style={styles.list}>
        {membersArray.map((m) => (
          <TouchableOpacity
            key={m.deviceId}
            style={[styles.row, m.deviceId === myDeviceId && styles.rowMine]}
            onPress={() => handleFocus(m.lng, m.lat)}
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
            <GlassIconButton icon="navigate-outline" size={16} tint={GLASS_INK_MUTED} />
          </TouchableOpacity>
        ))}
        {membersArray.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No members online</Text>
          </View>
        )}
      </View>
    </GlassSheet>
  );
}

const styles: Record<string, any> = {
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.5)",
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  list: {
    paddingVertical: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.4)",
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
    borderWidth: 2,
    borderColor: "#FFFFFF",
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
