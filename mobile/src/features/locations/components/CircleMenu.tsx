import { Share, StyleSheet, Text, TouchableOpacity, View, type ViewProps } from "react-native";
import React, { useCallback, useEffect, useState } from "react";

import { GlassIconButton } from "@/shared/components/GlassIconButton";
import { glassButton, glassCard, GLASS_PURPLE } from "@/shared/theme/glass";
import { getUserCircles } from "@/lib/db";

type CircleMenuProps = ViewProps & {
  circleId: string | null;
  circleName: string | null;
  onCircleChange: (circleId: string, circleName: string) => void;
  onSettings: () => void;
};

export function CircleMenu({
  circleId,
  circleName,
  onCircleChange,
  onSettings,
  ...props
}: CircleMenuProps) {
  const [circles, setCircles] = useState<{ id: string; name: string; inviteCode: string }[]>([]);
  const [open, setOpen] = useState(false);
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
      setOpen(false);
    },
    [onCircleChange],
  );

  const handleShare = useCallback(async () => {
    const code = circleId ? circleId.slice(0, 6).toUpperCase() : "";
    try {
      await Share.share({
        title: "Join my Life360 circle",
        message: `Use invite code ${code || circleId?.slice(0, 6) || ""} to join my circle.`,
      });
    } catch {
      // sharing cancelled or unavailable
    }
  }, [circleId]);

  const handleAnchorLayout = useCallback((e: any) => {
    setAnchorY(e.nativeEvent.layout.y);
  }, []);

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        onLayout={handleAnchorLayout}
        style={[glassButton(), styles.pill]}
        onPress={() => setOpen(!open)}
      >
        <Text style={styles.pillText}>{circleName || "No Circle"}</Text>
        <Text style={styles.pillSub}>{circleId ? circleId.slice(0, 8) : "—"}</Text>
      </TouchableOpacity>

      {open && (
        <View style={[styles.menu, { top: anchorY }]}>
          <TouchableOpacity
            style={styles.menuItem}
            onPress={handleShare}
          >
            <GlassIconButton icon="share-social" size={16} tint={GLASS_PURPLE} />
            <Text style={styles.menuItemText}>Copy Invite Code</Text>
          </TouchableOpacity>
          {circles.map((c) => (
            <TouchableOpacity
              key={c.id}
              style={styles.menuItem}
              onPress={() => handleSwitch(c.id, c.name)}
            >
              <GlassIconButton icon="people" size={16} tint="#6B6B73" />
              <Text style={styles.menuItemText}>{c.name}</Text>
              <Text style={styles.menuItemSub}>{c.inviteCode}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={styles.menuItem}
            onPress={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <GlassIconButton icon="settings" size={16} tint="#6B6B73" />
            <Text style={styles.menuItemText}>Circle Settings</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 130,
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
    paddingVertical: 4,
    ...glassCard(),
  },
  menuItem: {
    flexDirection: "row",
    padding: 10,
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.4)",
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
