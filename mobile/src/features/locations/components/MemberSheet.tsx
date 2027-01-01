import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GLASS_INK, GLASS_PURPLE } from "@/shared/theme/glass";
import { formatDuration, sinceLabel } from "@/features/locations/utils/geo";
import { isSharingPaused } from "@/features/locations/utils/sharing";
import { describeTrackingStatus } from "@/features/locations/utils/trackingStatus";
import { hasValidCoordinates } from "@/features/locations/utils/directions";
import type { MemberPresence, MemberLocation } from "@/features/locations/types";

type MemberSheetProps = {
  onClose: () => void;
  member: MemberLocation | null;
  presence: MemberPresence | null;
  address: string | null;
  onHistory?: () => void;
  onDirections?: (lat: number, lng: number) => void;
};

const INK = "#1F1B2D";
const MUTED = "#746F80";
const CARD_BG = "#F6F4FA";
const CARD_DIVIDER = "rgba(36, 0, 71, 0.08)";
const AVATAR_BG = "#EEE7FB";
const AVATAR_INK = "#4B2188";
const CLOSE_BG = "#F4F3F7";
const SECONDARY_BG = "#F3F1F8";
const SECONDARY_PRESSED = "#EAE6F3";
const SECONDARY_ICON_BG = "#E8E1F6";
const LOW_BATTERY = "#DC2626";
const CHARGING_BATTERY = "#059669";
const OFFLINE_GRAY = "#9CA3AF";
const PAUSED_PURPLE = "#7C3AED";
const IDLE_AMBER = "#F59E0B";
const MOVING_BLUE = "#3B82F6";
const PLACE_GREEN = "#10B981";

export function MemberSheet({
  onClose,
  member,
  presence,
  address,
  onHistory,
  onDirections,
}: MemberSheetProps) {
  const place = presence?.place ?? null;
  const placeName = place?.name ?? member?.placeName ?? null;
  const status =
    presence?.status ?? member?.status ?? (placeName ? "at_place" : undefined);
  const trackingStatus = presence?.trackingStatus ?? member?.trackingStatus;
  const trackingReason = presence?.trackingReason ?? member?.trackingReason;
  const duration = presence?.durationMinutes ?? 0;
  const paused = isSharingPaused(member, presence);
  const batteryPaused =
    presence?.batterySharingPaused === true ||
    member?.batterySharingPaused === true;
  const speedPaused =
    presence?.speedSharingPaused === true ||
    member?.speedSharingPaused === true;
  const since = sinceLabel(presence?.since ?? member?.lastSeenAt ?? null);
  const lastSeen = sinceLabel(
    presence?.lastSeenAt ?? member?.lastSeenAt ?? null
  );
  const battery = batteryPaused
    ? null
    : (presence?.batteryLevel ?? member?.batteryLevel ?? null);
  const isCharging = batteryPaused
    ? false
    : (presence?.isCharging ?? member?.isCharging ?? false);

  const displayName = member?.displayName?.trim() || "Member";
  const initial = displayName.charAt(0).toUpperCase() || "?";
  const summary = buildSummary({
    status,
    trackingStatus,
    trackingReason,
    placeName,
    address,
    duration,
    since,
    lastSeen,
    paused,
  });

  const showBatteryPausedChip = !paused && batteryPaused;
  const showSpeedPausedNote = !paused && speedPaused;
  const batteryText = battery != null ? `${Math.round(battery)}%` : null;
  const batteryColor = isCharging
    ? CHARGING_BATTERY
    : battery != null && battery < 20
      ? LOW_BATTERY
      : MUTED;
  const canOpenDirections =
    member != null && hasValidCoordinates(member.lat, member.lng);

  const handleDirections = () => {
    if (!member || !canOpenDirections) return;
    onDirections?.(member.lat, member.lng);
  };

  const summaryAccessibility = [
    summary.headline,
    summary.locationTitle,
    summary.locationSubtitle,
    showBatteryPausedChip
      ? "Battery paused"
      : batteryText
        ? `Battery ${batteryText}${isCharging ? ", charging" : ""}`
        : null,
    showSpeedPausedNote ? "Speed paused" : null,
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <View style={styles.sheet}>
      <View style={styles.handleArea}>
        <View style={styles.handle} />
      </View>

      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText} allowFontScaling={false}>
            {initial}
          </Text>
        </View>
        <Text style={styles.name} numberOfLines={1}>
          {displayName}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={6}
          onPress={onClose}
          style={({ pressed }) => [
            styles.closeButton,
            pressed && styles.closeButtonPressed,
          ]}
        >
          <Ionicons name="close" size={20} color={INK} />
        </Pressable>
      </View>

      <View style={styles.body}>
        <View
          style={styles.summaryCard}
          accessible
          accessibilityLabel={summaryAccessibility}
        >
          <View style={styles.summaryTop}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    trackingStatus === "stopped_updating"
                      ? OFFLINE_GRAY
                      : statusColor(status, paused),
                },
              ]}
            />
            <Text style={styles.headline}>{summary.headline}</Text>
            {showBatteryPausedChip ? (
              <View style={styles.batteryChip}>
                <Ionicons
                  name="pause-circle-outline"
                  size={14}
                  color={MUTED}
                />
                <Text style={[styles.batteryText, styles.batteryPausedText]}>
                  Battery paused
                </Text>
              </View>
            ) : batteryText != null ? (
              <View style={styles.batteryChip}>
                <Ionicons
                  name={batteryIconName(battery, isCharging)}
                  size={15}
                  color={batteryColor}
                />
                <Text style={[styles.batteryText, { color: batteryColor }]}>
                  {batteryText}
                </Text>
              </View>
            ) : null}
          </View>

          {showSpeedPausedNote ? (
            <View style={styles.pausedMetricRow}>
              <Ionicons
                name="speedometer-outline"
                size={14}
                color={MUTED}
              />
              <Text style={styles.pausedMetricText}>Speed paused</Text>
            </View>
          ) : null}

          {summary.locationTitle ? (
            <View style={styles.locationRow}>
              <Ionicons
                name="location-outline"
                size={17}
                color={GLASS_PURPLE}
                style={styles.locationIcon}
              />
              <View style={styles.locationText}>
                <Text style={styles.locationTitle} numberOfLines={2}>
                  {summary.locationTitle}
                </Text>
                {summary.locationSubtitle ? (
                  <Text style={styles.locationSubtitle} numberOfLines={2}>
                    {summary.locationSubtitle}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.actions}>
          {onHistory ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Location history"
              onPress={onHistory}
              style={({ pressed }) => [
                styles.secondaryAction,
                pressed && styles.secondaryActionPressed,
              ]}
            >
              <View style={styles.secondaryIconWrap}>
                <Ionicons
                  name="time-outline"
                  size={18}
                  color={GLASS_PURPLE}
                />
              </View>
              <Text
                style={styles.secondaryLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                Location history
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Directions in Google Maps"
            accessibilityState={{ disabled: !canOpenDirections }}
            disabled={!canOpenDirections}
            onPress={handleDirections}
            style={({ pressed }) => [
              styles.primaryAction,
              !canOpenDirections && styles.actionDisabled,
              pressed && canOpenDirections && styles.primaryActionPressed,
            ]}
          >
            <View style={styles.primaryIconWrap}>
              <Ionicons name="navigate" size={16} color="#FFFFFF" />
            </View>
            <Text
              style={styles.primaryLabel}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              Directions
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

type SummaryInput = {
  status: string | undefined;
  trackingStatus?: "live" | "stale" | "stopped_updating" | "offline";
  trackingReason?: "sharing_paused" | "permission_denied" | "service_stopped" | "no_recent_location" | null;
  placeName: string | null;
  address: string | null;
  duration: number;
  since: string;
  lastSeen: string;
  paused: boolean;
};

type SummaryContent = {
  headline: string;
  locationTitle: string | null;
  locationSubtitle: string | null;
};

function buildSummary({
  status,
  trackingStatus,
  trackingReason,
  placeName,
  address,
  duration,
  since,
  lastSeen,
  paused,
}: SummaryInput): SummaryContent {
  const trimmedAddress = address?.trim() || null;
  const trimmedPlace = placeName?.trim() || null;
  let headline: string;
  let locationTitle: string | null = trimmedPlace ?? trimmedAddress;
  let locationSubtitle: string | null = null;

  if (paused) {
    return {
      headline: "Sharing paused",
      locationTitle: "Location sharing is off on their device.",
      locationSubtitle: lastSeen ? `Last seen ${lastSeen}` : null,
    };
  }

  const trackingCopy = describeTrackingStatus(trackingStatus, trackingReason);
  if (trackingCopy) {
    return {
      headline: trackingCopy.title,
      locationTitle: trackingCopy.detail,
      locationSubtitle: lastSeen ? `Last seen ${lastSeen}` : null,
    };
  }

  if (status === "at_place" || trimmedPlace) {
    if (duration >= 1) {
      headline = `Here for ${formatDuration(duration)}`;
      if (trimmedPlace && trimmedAddress && trimmedAddress !== trimmedPlace) {
        locationSubtitle = trimmedAddress;
      }
    } else if (trimmedPlace) {
      headline = `At ${trimmedPlace}`;
      locationTitle =
        trimmedAddress && trimmedAddress !== trimmedPlace
          ? trimmedAddress
          : null;
    } else {
      headline = "At a place";
      locationTitle = trimmedAddress;
    }
  } else if (status === "idle") {
    headline =
      duration >= 1
        ? `Idle for ${formatDuration(duration)}`
        : since
          ? `Idle since ${since}`
          : "Idle";
  } else if (status === "moving") {
    headline = since ? `On the move since ${since}` : "On the move";
  } else if (status === "offline") {
    headline = "Offline or app closed";
    locationTitle = "Their device is offline or the SafeCordon app is closed.";
    locationSubtitle = lastSeen ? `Last seen ${lastSeen}` : null;
  } else {
    headline = since ? `Last seen ${since}` : "Location unavailable";
  }

  return { headline, locationTitle, locationSubtitle };
}

function statusColor(status: string | undefined, paused = false): string {
  if (paused) return PAUSED_PURPLE;
  switch (status) {
    case "at_place":
      return PLACE_GREEN;
    case "moving":
      return MOVING_BLUE;
    case "idle":
      return IDLE_AMBER;
    case "offline":
      return OFFLINE_GRAY;
    default:
      return OFFLINE_GRAY;
  }
}

function batteryIconName(
  level: number | null,
  charging: boolean
): keyof typeof Ionicons.glyphMap {
  if (charging) return "battery-charging";
  if (level == null) return "battery-dead";
  const rounded = Math.round(level);
  if (rounded >= 80) return "battery-full";
  if (rounded >= 20) return "battery-half";
  return "battery-dead";
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: "#FFFFFF",
  },
  handleArea: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 6,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D8D6DF",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 14,
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: AVATAR_BG,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 18,
    fontWeight: "800",
    color: AVATAR_INK,
    lineHeight: 22,
    textAlign: "center",
    includeFontPadding: false,
  },
  name: {
    flex: 1,
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: -0.3,
    color: INK,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: CLOSE_BG,
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonPressed: {
    backgroundColor: "#EBE9F0",
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    gap: 14,
  },
  summaryCard: {
    backgroundColor: CARD_BG,
    borderRadius: 18,
    padding: 16,
  },
  summaryTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 7,
  },
  headline: {
    flex: 1,
    fontSize: 19,
    lineHeight: 25,
    fontWeight: "700",
    letterSpacing: -0.2,
    color: INK,
  },
  batteryChip: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: 5,
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: 2,
  },
  batteryText: {
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  batteryPausedText: {
    fontSize: 12,
    fontWeight: "600",
    color: MUTED,
  },
  pausedMetricRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 8,
    paddingLeft: 18,
  },
  pausedMetricText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: MUTED,
  },
  locationRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: CARD_DIVIDER,
  },
  locationIcon: {
    marginTop: 1,
    marginRight: 8,
  },
  locationText: {
    flex: 1,
  },
  locationTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "600",
    color: GLASS_INK,
  },
  locationSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "400",
    color: MUTED,
    marginTop: 2,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  primaryAction: {
    flex: 1,
    height: 54,
    borderRadius: 16,
    backgroundColor: GLASS_PURPLE,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    shadowColor: GLASS_PURPLE,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.22,
    shadowRadius: 10,
    elevation: 5,
  },
  primaryActionPressed: {
    opacity: 0.9,
  },
  actionDisabled: {
    backgroundColor: "#C9C3D6",
    shadowOpacity: 0,
    elevation: 0,
  },
  primaryIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 7,
  },
  primaryLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  secondaryAction: {
    flex: 1,
    height: 54,
    borderRadius: 16,
    backgroundColor: SECONDARY_BG,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  secondaryActionPressed: {
    backgroundColor: SECONDARY_PRESSED,
  },
  secondaryIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: SECONDARY_ICON_BG,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 7,
  },
  secondaryLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
});

MemberSheet.displayName = "MemberSheet";
