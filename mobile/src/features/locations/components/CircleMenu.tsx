import { Share, StyleSheet, Text, TouchableOpacity, View, type ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useState } from "react";

import { GlassPill } from "@/shared/components/GlassPill";
import { GlassSurface } from "@/shared/components/GlassSurface";
import { glassSurface, GLASS_PURPLE, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { getUserCircles } from "@/lib/db";

type CircleMenuProps = ViewProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  circleId: string | null;
  circleName: string | null;
  inviteCode?: string | null;
  memberCount?: number;
  onCircleChange: (circleId: string, circleName: string) => void;
  onSettings: () => void;
};

export function CircleMenu({
  open,
  onOpenChange,
  circleId,
  circleName,
  inviteCode,
  memberCount,
  onCircleChange,
  onSettings,
  ...props
}: CircleMenuProps) {
  const [circles, setCircles] = useState<{ id: string; name: string; inviteCode: string }[]>([]);
  const [anchorY, setAnchorY] = useState(0);

  useEffect(() => {
    (async () => {
      const saved = await getUserCircles();
      setCircles(saved);
    })();
  }, []);

  const handleSwitch = useCallback(
    (id: string, name: string) => {
      onCircleChange(id, name);
      onOpenChange(false);
    },
    [onCircleChange, onOpenChange],
  );

  const handleShare = useCallback(async () => {
    const code = inviteCode || circleId?.slice(0, 6).toUpperCase() || "";
    try {
      await Share.share({
        title: "Join my Life360 circle",
        message: `Use invite code ${code} to join my circle.`,
      });
    } catch {
      // sharing cancelled or unavailable
    }
  }, [inviteCode, circleId]);

  const handleAnchorLayout = useCallback((e: any) => {
    setAnchorY(e.nativeEvent.layout.y + e.nativeEvent.layout.height);
  }, []);

  return (
    <View style={[styles.wrapper, ...(props.style ? [props.style] : [])]}>
      <View onLayout={handleAnchorLayout} style={styles.pillWrap}>
        <GlassPill
          onPress={() => onOpenChange(!open)}
          disabled={!circleId}
          style={styles.pill}
        >
          <Text style={styles.pillText}>{circleName || "No Circle"}</Text>
          {memberCount != null ? (
            <Text style={styles.pillSub}>{memberCount} members</Text>
          ) : (
            <Text style={styles.pillSub}>{circleId ? circleId.slice(0, 8) : "—"}</Text>
          )}
          <Ionicons name="chevron-down" size={16} color={GLASS_INK_MUTED} />
        </GlassPill>
      </View>

      {open && (
        <View style={[styles.menu, { top: anchorY }]}>
          <GlassSurface style={styles.menuSurface} tint="default">
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleShare}
            >
              <Ionicons name="share-social-outline" size={16} color={GLASS_PURPLE} style={styles.menuIcon} />
              <Text style={styles.menuItemText}>Share Invite Code</Text>
            </TouchableOpacity>
            {circles.map((c) => (
              <TouchableOpacity
                key={c.id}
                style={styles.menuItem}
                activeOpacity={0.7}
                onPress={() => handleSwitch(c.id, c.name)}
              >
                <Ionicons name="people-outline" size={16} color={GLASS_INK_MUTED} style={styles.menuIcon} />
                <Text style={styles.menuItemText}>{c.name}</Text>
                <Text style={styles.menuItemSub}>{c.inviteCode}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.menuItem}
              activeOpacity={0.7}
              onPress={() => {
                onOpenChange(false);
                onSettings();
              }}
            >
              <Ionicons name="settings-outline" size={16} color={GLASS_INK_MUTED} style={styles.menuIcon} />
              <Text style={styles.menuItemText}>Circle Settings</Text>
            </TouchableOpacity>
          </GlassSurface>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
    zIndex: 20,
  },
  pillWrap: {
    // measure anchor for dropdown placement
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
  },
  pillText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  pillSub: {
    fontSize: 11,
    color: "#9CA3AF",
    marginLeft: 6,
  },
  menu: {
    position: "absolute",
    left: 0,
    width: 220,
    marginTop: 8,
  },
  menuSurface: {
    paddingVertical: 4,
    ...glassSurface(),
  },
  menuItem: {
    flexDirection: "row",
    padding: 12,
    alignItems: "center",
    gap: 10,
  },
  menuIcon: {
    width: 20,
  },
  menuItemText: {
    fontSize: 14,
    color: "#3A3A3E",
    fontWeight: "500",
    flex: 1,
  },
  menuItemSub: {
    fontSize: 11,
    color: "#9CA3AF",
  },
});
