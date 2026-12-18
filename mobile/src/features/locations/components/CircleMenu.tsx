import { Share, StyleSheet, Text, TouchableOpacity, View, type ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useState } from "react";

import { GlassPill } from "@/shared/components/GlassPill";
import { GlassSurface } from "@/shared/components/GlassSurface";
import { glassSurface, GLASS_PURPLE, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { getMyCircles } from "@/features/circles/services/circles";
import {
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import {
  buildInviteUrl,
  getCircleInvite,
  inviteStatus,
} from "@/features/circles/services/invites";

type CircleMenuProps = ViewProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  circleId: string | null;
  circleName: string | null;
  circleIcon?: CircleIcon | null;
  inviteCode?: string | null;
  memberCount?: number;
  onCircleChange: (circleId: string, circleName: string) => void;
  onSettings: () => void;
  onJoinCircle?: () => void;
  onCreateCircle?: () => void;
};

export function CircleMenu({
  open,
  onOpenChange,
  circleId,
  circleName,
  circleIcon,
  inviteCode,
  memberCount,
  onCircleChange,
  onSettings,
  onJoinCircle,
  onCreateCircle,
  ...props
}: CircleMenuProps) {
  const [circles, setCircles] = useState<{ id: string; name: string; inviteCode: string; icon?: CircleIcon }[]>([]);
  const [anchorY, setAnchorY] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const saved = await getMyCircles();
        if (!cancelled) setCircles(saved);
      } catch {
        if (!cancelled) setCircles([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleSwitch = useCallback(
    (id: string, name: string) => {
      onCircleChange(id, name);
      onOpenChange(false);
    },
    [onCircleChange, onOpenChange],
  );

  const handleShare = useCallback(async () => {
    let message = inviteCode
      ? `Use invite code ${inviteCode} to join my circle on SafeCordon.`
      : `Join my circle on SafeCordon${circleName ? ` "${circleName}"` : ""}.`;
    try {
      // Prefer the shareable link (works even before the app is installed);
      // fall back to the plain code when no active invite can be loaded.
      if (circleId) {
        const invite = await getCircleInvite(circleId).catch(() => null);
        if (invite && inviteStatus(invite) === "active") {
          message = `Join my SafeCordon circle${circleName ? ` "${circleName}"` : ""}: ${buildInviteUrl(invite.token)}\nOr open SafeCordon and enter code ${invite.code}.`;
        }
      }
      await Share.share({
        title: "Join my circle",
        message,
      });
    } catch {
      // sharing cancelled or unavailable
    }
  }, [inviteCode, circleId, circleName]);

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
          <Ionicons
            name={normalizeCircleIcon(circleIcon)}
            size={16}
            color={GLASS_PURPLE}
            style={styles.pillIcon}
          />
          <Text
            style={styles.pillText}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {circleName || "No Circle"}
          </Text>
          {memberCount != null ? (
            <Text style={styles.pillSub}>{memberCount} members</Text>
          ) : (
            <Text style={styles.pillSub}>{circleId ? circleId.slice(0, 8) : ","}</Text>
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
              <Text style={styles.menuItemText}>Share Invite Link</Text>
            </TouchableOpacity>
            {onCreateCircle && (
              <TouchableOpacity
                style={styles.menuItem}
                activeOpacity={0.7}
                onPress={() => {
                  onOpenChange(false);
                  onCreateCircle();
                }}
              >
                <Ionicons name="add-circle-outline" size={16} color={GLASS_PURPLE} style={styles.menuIcon} />
                <Text style={styles.menuItemText}>Create a Circle</Text>
              </TouchableOpacity>
            )}
            {onJoinCircle && (
              <TouchableOpacity
                style={styles.menuItem}
                activeOpacity={0.7}
                onPress={() => {
                  onOpenChange(false);
                  onJoinCircle();
                }}
              >
                <Ionicons name="person-add-outline" size={16} color={GLASS_PURPLE} style={styles.menuIcon} />
                <Text style={styles.menuItemText}>Join a Circle</Text>
              </TouchableOpacity>
            )}
            {circles.map((c) => (
              <TouchableOpacity
                key={c.id}
                style={styles.menuItem}
                activeOpacity={0.7}
                onPress={() => handleSwitch(c.id, c.name)}
              >
                <Ionicons
                  name={normalizeCircleIcon(c.icon)}
                  size={16}
                  color={GLASS_INK_MUTED}
                  style={styles.menuIcon}
                />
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
    flexShrink: 1,
    minWidth: 0,
  },
  pillWrap: {
    // measure anchor for dropdown placement
    minWidth: 0,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
  },
  pillIcon: {
    marginRight: 6,
  },
  pillText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_PURPLE,
    flexShrink: 1,
  },
  pillSub: {
    fontSize: 11,
    color: "#9CA3AF",
    marginLeft: 6,
    flexShrink: 0,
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
