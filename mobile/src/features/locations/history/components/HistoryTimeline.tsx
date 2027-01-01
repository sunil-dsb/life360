import React from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import type {
  HistoryGapItem,
  HistoryItem,
  HistoryStopItem,
  HistoryTripItem,
} from "../dayStory";
import { formatClock } from "../historyDate";
import {
  formatDistance,
  formatDuration,
  formatTimeRange,
} from "../historyFormat";
import { PIN_ART } from "../pinArt";
import { HISTORY_COLORS } from "../theme";
import { TIME_OF_DAY, timeOfDayForMs } from "../timeOfDay";
import type { StopLabel } from "../useStopLabels";

function stopTimeText(stop: HistoryStopItem, isToday: boolean): string {
  if (stop.isFinal) {
    if (isToday) return `Since ${formatClock(stop.startedMs)}`;
    return `Arrived ${formatClock(stop.startedMs)} · last seen ${formatClock(stop.endedMs)}`;
  }
  return `${formatTimeRange(stop.startedMs, stop.endedMs)} · ${formatDuration(
    stop.endedMs - stop.startedMs,
  )}`;
}

function tripTimeText(trip: HistoryTripItem): string {
  const rangeDuration = `${formatTimeRange(trip.startedMs, trip.endedMs)} · ${formatDuration(
    trip.durationMs,
  )} · about ${formatDistance(trip.distanceMeters)}`;
  return rangeDuration;
}

function TripRow({
  item,
  selected,
  onPress,
  onLayout,
}: {
  item: HistoryTripItem;
  selected: boolean;
  onPress: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const meta = tripTimeText(item);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        item.standalone
          ? `Movement recorded. ${meta}`
          : `Trip. ${formatTimeRange(item.startedMs, item.endedMs)}, ${formatDuration(
              item.durationMs,
            )}, about ${formatDistance(item.distanceMeters)}`
      }
      accessibilityState={{ selected }}
      onPress={onPress}
      onLayout={onLayout}
      style={({ pressed }) => [
        styles.tripRow,
        selected && styles.rowSelected,
        pressed && !selected && styles.rowPressed,
      ]}
    >
      <View style={styles.rail} pointerEvents="none">
        <View style={[styles.railLine, selected && styles.railLineSelected]} />
        <View style={[styles.railNode, selected && styles.railNodeSelected]}>
          <Ionicons
            name="navigate-outline"
            size={12}
            color={selected ? HISTORY_COLORS.accentDark : HISTORY_COLORS.muted}
          />
        </View>
      </View>
      <View style={styles.tripBody}>
        {item.standalone ? (
          <Text style={styles.tripTitle}>Movement recorded</Text>
        ) : null}
        <Text style={[styles.tripMeta, selected && styles.tripMetaSelected]}>
          {meta}
        </Text>
      </View>
    </Pressable>
  );
}

function GapRow({
  item,
  selected,
  onPress,
  onLayout,
}: {
  item: HistoryGapItem;
  selected: boolean;
  onPress: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const meta = formatTimeRange(item.startedMs, item.endedMs);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`No location recorded for ${formatDuration(
        item.durationMs,
      )}, ${formatTimeRange(item.startedMs, item.endedMs)}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      onLayout={onLayout}
      style={({ pressed }) => [
        styles.tripRow,
        selected && styles.rowSelected,
        pressed && !selected && styles.rowPressed,
      ]}
    >
      <View style={styles.rail} pointerEvents="none">
        <View style={[styles.railLine, styles.gapRailLine]} />
        <View style={[styles.railNode, selected && styles.railNodeSelected]}>
          <Ionicons
            name="hourglass-outline"
            size={11}
            color={selected ? HISTORY_COLORS.accentDark : HISTORY_COLORS.faint}
          />
        </View>
      </View>
      <View style={styles.tripBody}>
        <Text style={styles.gapTitle}>No location recorded</Text>
        <Text style={[styles.gapMeta, selected && styles.tripMetaSelected]}>
          {formatDuration(item.durationMs)} · {meta}
        </Text>
      </View>
    </Pressable>
  );
}

function StopRow({
  stop,
  label,
  selected,
  isToday,
  onPress,
  onLayout,
}: {
  stop: HistoryStopItem;
  label: StopLabel | undefined;
  selected: boolean;
  isToday: boolean;
  onPress: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const title = label?.title ?? null;
  const subtitle = label?.subtitle ?? null;
  const icon = (label?.icon ?? "location") as keyof typeof Ionicons.glyphMap;
  const timeText = stopTimeText(stop, isToday);
  const titleForA11y = title ?? "Unnamed place";
  const period = timeOfDayForMs(stop.startedMs);
  const periodLabel = TIME_OF_DAY[period].label;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${periodLabel} stop, ${titleForA11y}${
        subtitle ? `, ${subtitle}` : ""
      }. ${timeText}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      onLayout={onLayout}
      style={({ pressed }) => [
        styles.stopRow,
        selected && styles.rowSelected,
        pressed && !selected && styles.rowPressed,
      ]}
    >
      <View style={styles.stopNode}>
        <Image
          source={PIN_ART[period]}
          style={[styles.stopPin, selected && styles.stopPinSelected]}
          resizeMode="contain"
          accessible={false}
        />
      </View>

      <View style={styles.stopBody}>
        <View style={styles.stopTitleRow}>
          <Ionicons
            name={icon}
            size={15}
            color={selected ? HISTORY_COLORS.accentDark : HISTORY_COLORS.accent}
            style={styles.stopTitleIcon}
          />
          <Text
            style={[
              styles.stopTitle,
              title == null && styles.stopTitlePending,
              selected && styles.stopTitleSelected,
            ]}
            numberOfLines={2}
          >
            {title ?? "Finding place…"}
          </Text>
        </View>

        {subtitle ? (
          <Text style={styles.stopSubtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}

        <Text
          style={[styles.stopMeta, selected && styles.stopMetaSelected]}
          numberOfLines={2}
        >
          {timeText}
        </Text>
      </View>
    </Pressable>
  );
}

type TimelineRowProps = {
  item: HistoryItem;
  labels: Record<string, StopLabel>;
  selected: boolean;
  isToday: boolean;
  onPress: (item: HistoryItem) => void;
  onLayout?: (id: string, y: number) => void;
};

export function TimelineRow({
  item,
  labels,
  selected,
  isToday,
  onPress,
  onLayout,
}: TimelineRowProps) {
  const handleLayout = onLayout
    ? (event: LayoutChangeEvent) => {
        onLayout(item.id, event.nativeEvent.layout.y);
      }
    : undefined;

  if (item.kind === "stop") {
    return (
      <StopRow
        stop={item}
        label={labels[item.id]}
        selected={selected}
        isToday={isToday}
        onPress={() => onPress(item)}
        onLayout={handleLayout}
      />
    );
  }
  if (item.kind === "trip") {
    return (
      <TripRow
        item={item}
        selected={selected}
        onPress={() => onPress(item)}
        onLayout={handleLayout}
      />
    );
  }
  return (
    <GapRow
      item={item}
      selected={selected}
      onPress={() => onPress(item)}
      onLayout={handleLayout}
    />
  );
}

/** Static skeleton rows shown while a day loads. */
export function TimelineSkeleton() {
  return (
    <View
      style={styles.skeletonWrap}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[0, 1, 2].map((index) => (
        <View key={index}>
          <View style={styles.skeletonStop}>
            <View style={styles.skeletonNode} />
            <View style={styles.skeletonBody}>
              <View style={[styles.skeletonBar, { width: "56%", height: 14 }]} />
              <View style={[styles.skeletonBar, { width: "74%", height: 11, marginTop: 8 }]} />
              <View style={[styles.skeletonBar, { width: "48%", height: 10, marginTop: 8 }]} />
            </View>
          </View>
          {index < 2 ? (
            <View style={styles.skeletonTrip}>
              <View style={styles.skeletonRail}>
                <View style={styles.skeletonRailBar} />
              </View>
              <View style={[styles.skeletonBar, { width: "52%", height: 10 }]} />
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rowSelected: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  rowPressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },

  stopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRadius: 18,
  },
  stopNode: {
    width: 28,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -2,
  },
  stopPin: {
    width: 24,
    height: 31,
  },
  stopPinSelected: {
    transform: [{ scale: 1.08 }],
  },
  stopBody: {
    flex: 1,
    marginLeft: 11,
  },
  stopTitleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  stopTitleIcon: {
    marginTop: 3,
    marginRight: 6,
  },
  stopTitle: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    letterSpacing: -0.1,
    color: HISTORY_COLORS.ink,
  },
  stopTitleSelected: {
    color: HISTORY_COLORS.accentDark,
  },
  stopTitlePending: {
    color: HISTORY_COLORS.faint,
    fontWeight: "600",
  },
  stopSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: HISTORY_COLORS.muted,
    marginTop: 2,
  },
  stopMeta: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
    marginTop: 5,
    fontVariant: ["tabular-nums"],
  },
  stopMetaSelected: {
    color: HISTORY_COLORS.inkSoft,
  },

  tripRow: {
    flexDirection: "row",
    alignItems: "stretch",
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 14,
  },
  rail: {
    width: 28,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 40,
  },
  railLine: {
    position: "absolute",
    top: -8,
    bottom: -8,
    width: 2,
    borderRadius: 1,
    backgroundColor: HISTORY_COLORS.track,
  },
  railLineSelected: {
    backgroundColor: HISTORY_COLORS.accentWashStrong,
  },
  gapRailLine: {
    backgroundColor: "#CFC7DD",
  },
  railNode: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: HISTORY_COLORS.sheet,
    alignItems: "center",
    justifyContent: "center",
  },
  railNodeSelected: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  tripBody: {
    flex: 1,
    marginLeft: 11,
    justifyContent: "center",
    paddingVertical: 7,
  },
  tripTitle: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    marginBottom: 1,
  },
  tripMeta: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
    color: HISTORY_COLORS.muted,
    fontVariant: ["tabular-nums"],
  },
  tripMetaSelected: {
    color: HISTORY_COLORS.inkSoft,
  },
  gapTitle: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "600",
    color: HISTORY_COLORS.inkSoft,
  },
  gapMeta: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
    color: HISTORY_COLORS.faint,
    fontVariant: ["tabular-nums"],
  },

  skeletonWrap: {
    paddingTop: 4,
  },
  skeletonStop: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingVertical: 14,
  },
  skeletonNode: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#EAE4F3",
  },
  skeletonBody: {
    flex: 1,
    marginLeft: 11,
    paddingTop: 2,
  },
  skeletonBar: {
    borderRadius: 6,
    backgroundColor: "#EAE4F3",
  },
  skeletonTrip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  skeletonRail: {
    width: 28,
    alignItems: "center",
  },
  skeletonRailBar: {
    width: 2,
    height: 20,
    backgroundColor: "#EAE4F3",
  },
});
