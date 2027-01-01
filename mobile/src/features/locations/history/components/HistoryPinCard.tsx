import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { formatClock } from "../historyDate";
import {
  formatAccuracyMeters,
  formatDuration,
  formatSpeedKmh,
} from "../historyFormat";
import type { HistoryPin } from "../historyPins";
import { PIN_ART } from "../pinArt";
import { HISTORY_COLORS } from "../theme";
import { TIME_OF_DAY } from "../timeOfDay";
import type { PinPlaceLabel } from "../usePinPlace";

type HistoryPinCardProps = {
  pin: HistoryPin;
  place: PinPlaceLabel;
  batterySharingPaused?: boolean;
  speedSharingPaused?: boolean;
  onClose: () => void;
};

function pinTimeText(pin: HistoryPin): string {
  const first = formatClock(pin.firstMs);
  if (Math.abs(pin.lastMs - pin.firstMs) < 60_000) return first;
  const last = formatClock(pin.lastMs);
  return first === last ? first : `${first} – ${last}`;
}

function MetricCell({
  icon,
  label,
  value,
  accent = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <View style={styles.metric}>
      <View style={styles.metricLabelRow}>
        <Ionicons
          name={icon}
          size={12}
          color={accent ? HISTORY_COLORS.accent : HISTORY_COLORS.muted}
        />
        <Text style={styles.metricLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.metricValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/**
 * Detail card for a selected pin: time-of-day period, place, time span plus
 * the sensor metrics collapsed into the pin (speed, battery, GPS accuracy).
 */
export function HistoryPinCard({
  pin,
  place,
  batterySharingPaused = false,
  speedSharingPaused = false,
  onClose,
}: HistoryPinCardProps) {
  const period = TIME_OF_DAY[pin.bucket];
  const timeText = pinTimeText(pin);
  const pointsLabel = `${pin.count} ${pin.count === 1 ? "point" : "points"}`;
  const durationMs = Math.max(0, pin.lastMs - pin.firstMs);
  const durationLabel = durationMs >= 60_000 ? formatDuration(durationMs) : null;
  const title = place.title ?? (place.loading ? "Finding place…" : "Recorded location");
  const speedText = speedSharingPaused
    ? "Paused"
    : formatSpeedKmh(pin.avgSpeedMps);
  const accuracyText = formatAccuracyMeters(pin.avgAccuracyMeters);
  const batteryText = batterySharingPaused
    ? "Paused"
    : pin.batteryLevel != null
      ? `${Math.round(pin.batteryLevel)}%`
      : null;
  const hasMetrics = speedText != null || accuracyText != null || batteryText != null;

  const metaText = [place.subtitle, durationLabel, pointsLabel]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  const summary = [
    period.label,
    timeText,
    durationLabel,
    title,
    place.subtitle,
    pointsLabel,
    speedSharingPaused ? "speed paused" : speedText,
    batterySharingPaused
      ? "battery paused"
      : batteryText
        ? `battery ${batteryText}${pin.isCharging ? ", charging" : ""}`
        : null,
    accuracyText ? `accuracy ${accuracyText}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Image
          source={PIN_ART[pin.bucket]}
          style={styles.pin}
          resizeMode="contain"
          accessible={false}
        />
        <View style={styles.body} accessible accessibilityLabel={summary}>
          <Text style={[styles.kicker, { color: period.ink }]} numberOfLines={1}>
            {period.label} · {timeText}
          </Text>
          <Text
            style={[
              styles.title,
              place.title == null && styles.titlePending,
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text style={styles.meta} numberOfLines={2}>
            {metaText}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss pin details"
          hitSlop={8}
          onPress={onClose}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={16} color={HISTORY_COLORS.muted} />
        </Pressable>
      </View>

      {hasMetrics ? (
        <View
          style={styles.metricsRow}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {speedText ? (
            <MetricCell
              icon={speedSharingPaused ? "pause-circle-outline" : "speedometer-outline"}
              label="Speed"
              value={speedText}
            />
          ) : null}
          {batteryText ? (
            <MetricCell
              icon={
                batterySharingPaused
                  ? "pause-circle-outline"
                  : pin.isCharging
                    ? "battery-charging-outline"
                    : "battery-half-outline"
              }
              label="Battery"
              value={batteryText}
              accent={!batterySharingPaused && pin.isCharging === true}
            />
          ) : null}
          {accuracyText ? (
            <MetricCell
              icon="locate-outline"
              label="Accuracy"
              value={accuracyText}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
    borderRadius: 22,
    backgroundColor: "rgba(255, 255, 255, 0.97)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HISTORY_COLORS.hairline,
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 8,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  pin: {
    width: 31,
    height: 41,
    marginRight: 10,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  kicker: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "700",
    letterSpacing: 0.15,
    fontVariant: ["tabular-nums"],
  },
  title: {
    marginTop: 2,
    fontSize: 15.5,
    lineHeight: 20,
    fontWeight: "700",
    letterSpacing: -0.1,
    color: HISTORY_COLORS.ink,
  },
  titlePending: {
    color: HISTORY_COLORS.faint,
    fontWeight: "600",
  },
  meta: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
    color: HISTORY_COLORS.muted,
  },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginLeft: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  pressed: {
    opacity: 0.72,
  },
  metricsRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  metric: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HISTORY_COLORS.hairline,
  },
  metricLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  metricLabel: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
  },
  metricValue: {
    marginTop: 3,
    fontSize: 13.5,
    lineHeight: 17,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
});
