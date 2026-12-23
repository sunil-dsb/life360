import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { EventFocusTheme } from "@/features/locations/utils/notificationEventFocus";
import {
  BUTTON_INK_DARK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  glassShadow,
} from "@/shared/theme/glass";

type NotificationEventBannerProps = {
  theme: EventFocusTheme;
  timeLabel: string;
  onClose: () => void;
};

/**
 * Compact floating pill anchored under the MapScreen header so the user
 * stays oriented while inspecting a past notification event.
 */
export function NotificationEventBanner({
  theme,
  timeLabel,
  onClose,
}: NotificationEventBannerProps) {
  const label = timeLabel ? `Viewing alert · ${timeLabel}` : "Viewing alert";
  return (
    <View style={[styles.banner, glassShadow(6)]}>
      <View style={[styles.bannerDot, { backgroundColor: theme.color }]} />
      <Text style={styles.bannerText} numberOfLines={1}>
        {label}
      </Text>
      <Pressable
        onPress={onClose}
        hitSlop={10}
        style={({ pressed }) => [styles.bannerClose, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Exit alert view"
      >
        <Ionicons name="close" size={12} color={BUTTON_INK_DARK} />
      </Pressable>
    </View>
  );
}

type NotificationEventCardProps = {
  theme: EventFocusTheme;
  title: string;
  body: string | null;
  deltaText: string | null;
  viewMode: "event" | "live";
  hasLiveTarget: boolean;
  hasEventTarget: boolean;
  canDirections: boolean;
  secondaryLabel: string | null;
  onSelectViewMode: (mode: "event" | "live") => void;
  onSecondaryAction?: () => void;
  onDirections?: () => void;
  onClose: () => void;
};

/**
 * Floating bottom Event Card shown instead of the plain MemberSheet whenever
 * the user lands on the map from a notification. No modal backdrop is used so
 * panning, zooming, and tapping map pins remain fluid.
 */
export function NotificationEventCard({
  theme,
  title,
  body,
  deltaText,
  viewMode,
  hasLiveTarget,
  hasEventTarget,
  canDirections,
  secondaryLabel,
  onSelectViewMode,
  onSecondaryAction,
  onDirections,
  onClose,
}: NotificationEventCardProps) {
  const eventToggleLabel = theme.isPlaceEvent ? "Place" : "Event spot";
  const showToggle = hasEventTarget && hasLiveTarget;

  return (
    <View style={[styles.card, glassShadow(12)]}>
      <View style={styles.headerRow}>
        <View style={[styles.iconTile, { backgroundColor: theme.softBg }]}>
          <Ionicons name={theme.icon} size={20} color={theme.color} />
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            <View style={[styles.badge, { backgroundColor: theme.softBg }]}>
              <Text style={[styles.badgeText, { color: theme.dark }]}>
                {theme.badgeLabel}
              </Text>
            </View>
          </View>
          {body ? (
            <Text style={styles.body} numberOfLines={2}>
              {body}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={onClose}
          hitSlop={10}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Dismiss alert card"
        >
          <Ionicons name="close" size={18} color={BUTTON_INK_DARK} />
        </Pressable>
      </View>

      {deltaText ? (
        <View style={[styles.deltaBar, { backgroundColor: theme.softBg }]}>
          <Ionicons name="time-outline" size={14} color={theme.dark} />
          <Text style={[styles.deltaText, { color: theme.dark }]} numberOfLines={2}>
            {deltaText}
          </Text>
        </View>
      ) : null}

      {showToggle && (
        <View style={styles.toggleRow}>
          <Pressable
            onPress={() => onSelectViewMode("event")}
            style={[
              styles.toggleSegment,
              viewMode === "event" && {
                backgroundColor: theme.color,
              },
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === "event" }}
          >
            <Ionicons
              name={theme.isPlaceEvent ? "location-outline" : "flag-outline"}
              size={14}
              color={viewMode === "event" ? "#FFFFFF" : BUTTON_INK_DARK}
            />
            <Text
              style={[
                styles.toggleLabel,
                viewMode === "event" && styles.toggleLabelActive,
              ]}
            >
              {eventToggleLabel}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onSelectViewMode("live")}
            style={[
              styles.toggleSegment,
              viewMode === "live" && styles.toggleSegmentLiveActive,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === "live" }}
          >
            <Ionicons
              name="radio-button-on-outline"
              size={14}
              color={viewMode === "live" ? "#FFFFFF" : BUTTON_INK_DARK}
            />
            <Text
              style={[
                styles.toggleLabel,
                viewMode === "live" && styles.toggleLabelActive,
              ]}
            >
              Live now
            </Text>
          </Pressable>
        </View>
      )}

      {(secondaryLabel || canDirections) && (
        <View style={styles.actionsRow}>
          {secondaryLabel && onSecondaryAction ? (
            <Pressable
              onPress={onSecondaryAction}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.actionBtnSecondary,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name={theme.isPlaceEvent ? "pulse-outline" : "time-outline"}
                size={15}
                color={BUTTON_INK_DARK}
              />
              <Text style={styles.actionBtnText}>{secondaryLabel}</Text>
            </Pressable>
          ) : null}
          {canDirections && onDirections ? (
            <Pressable
              onPress={onDirections}
              style={({ pressed }) => [
                styles.actionBtn,
                { backgroundColor: GLASS_PURPLE },
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              <Ionicons name="navigate-outline" size={15} color="#FFFFFF" />
              <Text style={[styles.actionBtnText, styles.actionBtnTextPrimary]}>
                Directions
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 10,
    paddingRight: 5,
    paddingVertical: 4.5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.14)",
    maxWidth: 245,
  },
  bannerDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  bannerText: {
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: "700",
    color: BUTTON_INK_DARK,
  },
  bannerClose: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#EFECF6",
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    backgroundColor: "rgba(255, 255, 255, 0.96)",
    borderRadius: 22,
    padding: 14,
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.12)",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 11,
  },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  titleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flexWrap: "wrap",
  },
  title: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "700",
    color: BUTTON_INK_DARK,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  body: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#F1EEF7",
    alignItems: "center",
    justifyContent: "center",
  },
  deltaBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 11,
  },
  deltaText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: "600",
  },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: "#F1EEF7",
    borderRadius: 12,
    padding: 3,
    gap: 4,
  },
  toggleSegment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 8,
    borderRadius: 10,
  },
  toggleSegmentLiveActive: {
    backgroundColor: GLASS_PURPLE,
  },
  toggleLabel: {
    fontSize: 12.5,
    fontWeight: "700",
    color: BUTTON_INK_DARK,
  },
  toggleLabelActive: {
    color: "#FFFFFF",
  },
  actionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 13,
  },
  actionBtnSecondary: {
    backgroundColor: "#F1EEF7",
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: BUTTON_INK_DARK,
  },
  actionBtnTextPrimary: {
    color: "#FFFFFF",
  },
  pressed: {
    opacity: 0.72,
  },
});
