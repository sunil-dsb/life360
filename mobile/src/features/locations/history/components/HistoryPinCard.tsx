import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { formatClock } from "../historyDate";
import type { HistoryPin } from "../historyPins";
import { PIN_ART } from "../pinArt";
import { HISTORY_COLORS } from "../theme";
import { TIME_OF_DAY } from "../timeOfDay";
import type { PinPlaceLabel } from "../usePinPlace";

type HistoryPinCardProps = {
  pin: HistoryPin;
  place: PinPlaceLabel;
  onClose: () => void;
};

function pinTimeText(pin: HistoryPin): string {
  const first = formatClock(pin.firstMs);
  if (Math.abs(pin.lastMs - pin.firstMs) < 60_000) return first;
  const last = formatClock(pin.lastMs);
  return first === last ? first : `${first} – ${last}`;
}

/**
 * Detail card for a tapped pin: time-of-day period, place, time span and how
 * many raw points the pin stands for.
 */
export function HistoryPinCard({ pin, place, onClose }: HistoryPinCardProps) {
  const period = TIME_OF_DAY[pin.bucket];
  const timeText = pinTimeText(pin);
  const pointsLabel = `${pin.count} ${pin.count === 1 ? "point" : "points"}`;
  const title = place.title ?? (place.loading ? "Finding place…" : "Recorded location");
  const summary = `${period.label}, ${timeText}, ${pointsLabel}${
    place.title ? `, ${place.title}` : ""
  }${place.subtitle ? `, ${place.subtitle}` : ""}`;

  return (
    <View style={styles.card}>
      <Image
        source={PIN_ART[pin.bucket]}
        style={styles.pin}
        resizeMode="contain"
        accessible={false}
      />
      <View
        style={styles.body}
        accessible
        accessibilityLabel={summary}
      >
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
        <Text
          style={styles.meta}
          numberOfLines={2}
        >
          {place.subtitle ? `${place.subtitle} · ` : ""}
          {pointsLabel}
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
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 11,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.97)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HISTORY_COLORS.hairline,
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 8,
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
});
