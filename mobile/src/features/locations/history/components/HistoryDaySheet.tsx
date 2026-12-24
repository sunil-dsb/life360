import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import Ionicons from "@expo/vector-icons/Ionicons";

import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import { ContentSwap, Presence } from "@/shared/components";
import type { DayStory, HistoryItem } from "../dayStory";
import type { HistoryPinData } from "../historyPins";
import {
  MAX_HISTORY_DAY_OFFSET,
  clampDayOffset,
  formatDayDate,
  formatDayHeading,
} from "../historyDate";
import {
  formatTimeFilterLabel,
  type HistoryTimeFilter,
} from "../historyTimeFilter";
import { buildDaySummary } from "../historyFormat";
import {
  SHEET_TOP_GAP_BASE,
  type HistorySheetHeights,
  type HistorySheetSnap,
} from "../historyLayout";
import { HISTORY_COLORS, sheetShadow } from "../theme";
import type { StopLabel } from "../useStopLabels";
import { HistoryPinLegend, HistoryPinLegendSkeleton } from "./HistoryPinLegend";
import { HistoryDateStrip } from "./HistoryDateStrip";
import { TimelineRow, TimelineSkeleton } from "./HistoryTimeline";

type HistoryDaySheetProps = {
  snap: HistorySheetSnap;
  onSnapChange: (snap: HistorySheetSnap) => void;
  dayOffset: number;
  onChangeDay: (dayOffset: number) => void;
  timeFilter: HistoryTimeFilter | null;
  onOpenDatePicker: () => void;
  onOpenTimeFilter: () => void;
  onClearTimeFilter: () => void;
  story: DayStory | null;
  pinData: HistoryPinData | null;
  labels: Record<string, StopLabel>;
  selectedId: string | null;
  onSelectItem: (item: HistoryItem) => void;
  loading: boolean;
  refreshing: boolean;
  error: Error | null;
  onRetry: () => void;
  onHeightsChange?: (heights: HistorySheetHeights) => void;
};

const SHEET_MIN_HEIGHT = 360;
const FALLBACK_HEADER_HEIGHT = 188;

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.stateCard}>
      <View style={styles.stateIcon}>
        <Ionicons name="cloud-offline-outline" size={22} color={HISTORY_COLORS.accent} />
      </View>
      <Text style={styles.stateTitle}>Couldn’t load this day</Text>
      <Text style={styles.stateBody}>
        Check your connection and try again. Your other days are still available.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
      >
        <Text style={styles.primaryButtonLabel}>Try again</Text>
      </Pressable>
    </View>
  );
}

function EmptyState({
  dayOffset,
  timeFilter,
  onPreviousDay,
  onOpenDatePicker,
  onOpenTimeFilter,
  onClearTimeFilter,
}: {
  dayOffset: number;
  timeFilter: HistoryTimeFilter | null;
  onPreviousDay: (() => void) | null;
  onOpenDatePicker: () => void;
  onOpenTimeFilter: () => void;
  onClearTimeFilter: () => void;
}) {
  const rangeLabel = timeFilter ? formatTimeFilterLabel(timeFilter) : null;
  return (
    <View style={styles.stateCard}>
      <View style={styles.stateIcon}>
        <Ionicons name="calendar-outline" size={22} color={HISTORY_COLORS.accent} />
      </View>
      <Text style={styles.stateTitle}>
        {rangeLabel ? "No places in this time range" : "No places recorded"}
      </Text>
      <Text style={styles.stateBody}>
        {rangeLabel
          ? `Nothing was recorded between ${rangeLabel}. Try another time range.`
          : `Nothing was recorded on ${formatDayDate(dayOffset)}. Try another day.`}
      </Text>
      <View style={styles.emptyActions}>
        {rangeLabel ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={onClearTimeFilter}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryButtonLabel}>Whole day</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={onOpenTimeFilter}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.primaryButtonLabel}>Change time</Text>
            </Pressable>
          </>
        ) : (
          <>
            {onPreviousDay ? (
              <Pressable
                accessibilityRole="button"
                onPress={onPreviousDay}
                style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryButtonLabel}>Previous day</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={onOpenDatePicker}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.primaryButtonLabel}>Choose a date</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

function BriefSignalState() {
  return (
    <View style={styles.briefCard}>
      <Text style={styles.briefText}>
        There wasn’t enough movement or stay time recorded to build a timeline for this day.
      </Text>
    </View>
  );
}

/**
 * Persistent bottom sheet for the day story: week strip, summary and timeline.
 *
 * Geometry: the sheet always has full height (leaving the top bar visible)
 * and is translated down so only the visible snap height sits on screen. This
 * keeps the list layout stable while dragging and lets the map glide underneath.
 */
export function HistoryDaySheet({
  snap,
  onSnapChange,
  dayOffset,
  onChangeDay,
  timeFilter,
  onOpenDatePicker,
  onOpenTimeFilter,
  onClearTimeFilter,
  story,
  pinData,
  labels,
  selectedId,
  onSelectItem,
  loading,
  refreshing,
  error,
  onRetry,
  onHeightsChange,
}: HistoryDaySheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReduceMotionEnabled();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const rowOffsetsRef = useRef<Record<string, number>>({});
  const lastScrolledRef = useRef<string | null>(null);

  const [headerHeight, setHeaderHeight] = useState(0);
  const timeFilterKey = timeFilter
    ? `${timeFilter.startMinutes}:${timeFilter.endMinutes}`
    : "all";

  const fullHeight = Math.max(
    SHEET_MIN_HEIGHT,
    windowHeight - insets.top - SHEET_TOP_GAP_BASE,
  );
  const peekVisible = Math.min(
    headerHeight > 0 ? headerHeight : FALLBACK_HEADER_HEIGHT,
    Math.max(150, fullHeight - 180),
  );
  const halfVisible = Math.min(
    fullHeight - 48,
    Math.max(Math.round(windowHeight * 0.55), peekVisible + 120),
  );

  const peekY = fullHeight - peekVisible;
  const halfY = fullHeight - halfVisible;
  const fullY = 0;

  const targetYForSnap = useCallback(
    (value: HistorySheetSnap) =>
      value === "peek" ? peekY : value === "half" ? halfY : fullY,
    [peekY, halfY, fullY],
  );

  // Report measured snap heights so map padding and the floating whole-day /
  // pin-detail controls sit exactly above the visible sheet edge.
  useEffect(() => {
    onHeightsChange?.({ peek: peekVisible, half: halfVisible, full: fullHeight });
  }, [peekVisible, halfVisible, fullHeight, onHeightsChange]);

  const translateY = useSharedValue(targetYForSnap(snap));
  const dragStartY = useSharedValue(0);
  const fromGesture = useSharedValue(false);

  useEffect(() => {
    // A release from the drag gesture already started its own settle
    // animation in onEnd. Re-running timing here restarted/retimed it.
    if (fromGesture.value) {
      fromGesture.value = false;
      return;
    }
    const target = targetYForSnap(snap);
    translateY.value = reduceMotion
      ? target
      : withTiming(target, { duration: 280, easing: Easing.out(Easing.cubic) });
    // Shared values from useSharedValue are stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, targetYForSnap, reduceMotion]);

  const pan = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .failOffsetX([-18, 18])
    .onBegin(() => {
      dragStartY.value = translateY.value;
    })
    .onUpdate((event) => {
      let next = dragStartY.value + event.translationY;
      if (next < 0) next = next * 0.22;
      if (next > peekY) next = peekY + (next - peekY) * 0.22;
      // Reanimated shared values are mutated from gesture worklets by design.
      // eslint-disable-next-line react-hooks/immutability
      translateY.value = next;
    })
    .onEnd((event) => {
      const projected = translateY.value + event.velocityY * 0.18;
      let bestKey: HistorySheetSnap = "peek";
      let bestY = peekY;
      let bestDistance = Math.abs(projected - peekY);
      if (Math.abs(projected - halfY) < bestDistance) {
        bestKey = "half";
        bestY = halfY;
        bestDistance = Math.abs(projected - halfY);
      }
      if (Math.abs(projected - fullY) < bestDistance) {
        bestKey = "full";
        bestY = fullY;
      }
      // Reanimated shared values are mutated from gesture worklets by design.
      // eslint-disable-next-line react-hooks/immutability
      translateY.value = reduceMotion
        ? bestY
        : withTiming(bestY, { duration: 240, easing: Easing.out(Easing.cubic) });
      // Reanimated shared values are mutated from gesture worklets by design.
      if (bestKey !== snap) {
        // eslint-disable-next-line react-hooks/immutability
        fromGesture.value = true;
        scheduleOnRN(onSnapChange, bestKey);
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const handleHeaderLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const measured = Math.round(event.nativeEvent.layout.height);
      setHeaderHeight((previous) =>
        Math.abs(previous - measured) > 1 ? measured : previous,
      );
    },
    [],
  );

  const handleRowLayout = useCallback((id: string, y: number) => {
    rowOffsetsRef.current[id] = y;
  }, []);

  // Reset scroll and remembered positions for a new day.
  useEffect(() => {
    rowOffsetsRef.current = {};
    lastScrolledRef.current = null;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [dayOffset, story?.fitKey, timeFilterKey]);

  // Bring a newly selected row into view once the sheet opens to half/full.
  useEffect(() => {
    if (!selectedId) {
      lastScrolledRef.current = null;
      return undefined;
    }
    if (snap === "peek") return undefined;
    if (lastScrolledRef.current === selectedId) return undefined;
    const timer = setTimeout(() => {
      const y = rowOffsetsRef.current[selectedId];
      if (y != null) {
        lastScrolledRef.current = selectedId;
        scrollRef.current?.scrollTo({ y: Math.max(0, y - 4), animated: true });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [selectedId, snap, story?.fitKey]);

  // When a day finishes loading empty or errored while the sheet is collapsed,
  // open it to half once so the explanation and actions are visible.
  const lastAutoOpenedRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading) {
      lastAutoOpenedRef.current = null;
      return;
    }
    const hasPoints = !!story && story.pointCount > 0;
    const problem =
      error && !hasPoints ? "error" : story && story.pointCount === 0 ? "empty" : null;
    if (!problem || snap !== "peek") return;
    const key = `${dayOffset}:${timeFilterKey}:${problem}`;
    if (lastAutoOpenedRef.current === key) return;
    lastAutoOpenedRef.current = key;
    onSnapChange("half");
  }, [loading, error, story, snap, dayOffset, timeFilterKey, onSnapChange]);

  const summary = useMemo(() => {
    if (!story) return "";
    return buildDaySummary({
      stopCount: story.stops.length,
      tripCount: story.trips.length,
      totalDistanceMeters: story.totalDistanceMeters,
      hasData: story.pointCount > 0,
    });
  }, [story]);

  const isToday = dayOffset === 0;
  const hasPoints = !!story && story.pointCount > 0;
  const showSkeleton = loading && !hasPoints;
  const showErrorOnly = !loading && !!error && !hasPoints;
  const showEmpty = !loading && !error && !!story && story.pointCount === 0;

  let content: React.ReactNode = null;
  if (showSkeleton) {
    content = <TimelineSkeleton />;
  } else if (showErrorOnly) {
    content = <ErrorState onRetry={onRetry} />;
  } else if (showEmpty) {
    content = (
      <EmptyState
        dayOffset={dayOffset}
        timeFilter={timeFilter}
        onPreviousDay={
          dayOffset < MAX_HISTORY_DAY_OFFSET
            ? () => onChangeDay(clampDayOffset(dayOffset + 1))
            : null
        }
        onOpenDatePicker={onOpenDatePicker}
        onOpenTimeFilter={onOpenTimeFilter}
        onClearTimeFilter={onClearTimeFilter}
      />
    );
  } else if (hasPoints && story && story.items.length === 0) {
    content = <BriefSignalState />;
  } else if (hasPoints && story) {
    content = (
      <>
        {error ? (
          <View style={styles.refreshBanner}>
            <Text style={styles.refreshBannerText}>
              Couldn’t refresh. Showing the copy already loaded.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={onRetry}
              hitSlop={8}
              style={({ pressed }) => [styles.bannerRetry, pressed && styles.pressed]}
            >
              <Text style={styles.bannerRetryLabel}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
        {story.items.map((item) => (
          <TimelineRow
            key={item.id}
            item={item}
            labels={labels}
            selected={selectedId === item.id}
            isToday={isToday}
            onPress={onSelectItem}
            onLayout={handleRowLayout}
          />
        ))}
      </>
    );
  }

  const toggleTimeline = () => {
    onSnapChange(snap === "peek" ? "full" : "peek");
  };

  const summaryText = showErrorOnly ? "Couldn’t load this day." : summary;
  const toggleHint = snap === "peek" ? "Show" : "Hide";
  const contentKey = showSkeleton
    ? "loading"
    : showErrorOnly
      ? "error"
      : showEmpty
        ? "empty"
        : hasPoints && story && story.items.length === 0
          ? "brief"
          : hasPoints && story
            ? "timeline"
            : "none";
  const summaryKey = showSkeleton ? "summary-loading" : summaryText || "empty";
  const legendKey = showSkeleton
    ? "legend-loading"
    : hasPoints && pinData
      ? "legend"
      : "legend-empty";

  return (
    <Animated.View
      style={[styles.sheet, { height: fullHeight }, sheetStyle]}
      pointerEvents="box-none"
    >
      <View style={styles.sheetInner}>
        <GestureDetector gesture={pan}>
          <View style={styles.header} onLayout={handleHeaderLayout}>
            <View style={styles.handleArea} pointerEvents="none">
              <View style={styles.handle} />
            </View>

            <View style={styles.weekWrap}>
              <HistoryDateStrip dayOffset={dayOffset} onChangeDay={onChangeDay} />
            </View>

            <Text style={styles.dayHeading} numberOfLines={1}>
              {formatDayHeading(dayOffset)}
            </Text>

            <View style={styles.summaryWrap}>
              <ContentSwap stateKey={summaryKey} animateHeight={false} rise={3}>
                {showSkeleton ? (
                  <View style={styles.summarySkeleton} />
                ) : (
                  <Text
                    style={[styles.summary, showErrorOnly && styles.summaryError]}
                    numberOfLines={2}
                  >
                    {summaryText || " "}
                  </Text>
                )}
              </ContentSwap>
            </View>

            <ContentSwap stateKey={legendKey} rise={3}>
              {showSkeleton ? (
                <HistoryPinLegendSkeleton />
              ) : hasPoints && pinData ? (
                <HistoryPinLegend pinData={pinData} />
              ) : (
                <View />
              )}
            </ContentSwap>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={snap === "peek" ? "Show timeline" : "Hide timeline"}
              hitSlop={6}
              onPress={toggleTimeline}
              style={({ pressed }) => [styles.timelineToggle, pressed && styles.togglePressed]}
            >
              <Text style={styles.timelineToggleLabel}>Timeline</Text>
              <View style={styles.timelineToggleHint}>
                <View style={styles.refreshSpinnerSlot}>
                  <Presence
                    visible={refreshing && !showSkeleton}
                    from="none"
                    duration={140}
                    exitDuration={100}
                  >
                    <ActivityIndicator
                      size="small"
                      color={HISTORY_COLORS.faint}
                      style={styles.refreshSpinner}
                    />
                  </Presence>
                </View>
                <Text style={styles.timelineToggleHintText}>{toggleHint}</Text>
                <Ionicons
                  name={snap === "peek" ? "chevron-up" : "chevron-down"}
                  size={16}
                  color={HISTORY_COLORS.muted}
                />
              </View>
            </Pressable>
          </View>
        </GestureDetector>

        <ScrollView
          ref={scrollRef}
          style={styles.list}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + 28 },
          ]}
          scrollEnabled={snap !== "peek"}
          showsVerticalScrollIndicator={false}
          overScrollMode="never"
        >
          <ContentSwap stateKey={contentKey}>{content}</ContentSwap>
        </ScrollView>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: HISTORY_COLORS.sheet,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    ...sheetShadow,
  },
  sheetInner: {
    flex: 1,
    backgroundColor: HISTORY_COLORS.sheet,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: "hidden",
  },
  header: {
    paddingHorizontal: 14,
    paddingBottom: 4,
    backgroundColor: HISTORY_COLORS.sheet,
  },
  handleArea: {
    height: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  handle: {
    width: 38,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D4CBE6",
  },
  weekWrap: {
    marginTop: 2,
    marginHorizontal: 2,
  },
  dayHeading: {
    marginTop: 4,
    paddingHorizontal: 6,
    fontSize: 21,
    lineHeight: 26,
    fontWeight: "700",
    letterSpacing: -0.3,
    color: HISTORY_COLORS.ink,
  },
  summaryWrap: {
    minHeight: 40,
    marginTop: 2,
    paddingHorizontal: 6,
    justifyContent: "center",
  },
  summary: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "400",
    color: HISTORY_COLORS.muted,
  },
  summaryError: {
    color: HISTORY_COLORS.danger,
  },
  summarySkeleton: {
    width: "72%",
    height: 13,
    borderRadius: 6,
    backgroundColor: "#EAE4F3",
  },
  timelineToggle: {
    height: 32,
    marginTop: 4,
    marginHorizontal: 2,
    paddingHorizontal: 6,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  togglePressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  timelineToggleLabel: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  timelineToggleHint: {
    flexDirection: "row",
    alignItems: "center",
  },
  timelineToggleHintText: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
    marginRight: 2,
  },
  refreshSpinner: {
    transform: [{ scale: 0.75 }],
  },
  refreshSpinnerSlot: {
    width: 20,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 2,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 6,
    paddingTop: 2,
  },

  stateCard: {
    alignItems: "center",
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 10,
  },
  stateIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: HISTORY_COLORS.accentWash,
    alignItems: "center",
    justifyContent: "center",
  },
  stateTitle: {
    marginTop: 12,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    textAlign: "center",
  },
  stateBody: {
    marginTop: 5,
    fontSize: 13.5,
    lineHeight: 19,
    color: HISTORY_COLORS.muted,
    textAlign: "center",
    maxWidth: 300,
  },
  primaryButton: {
    marginTop: 16,
    height: 46,
    paddingHorizontal: 20,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
    shadowColor: HISTORY_COLORS.accentDark,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  primaryButtonLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  secondaryButton: {
    marginTop: 16,
    height: 46,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    flexGrow: 1,
  },
  secondaryButtonLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  emptyActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    alignSelf: "stretch",
    maxWidth: 330,
    width: "100%",
    marginHorizontal: "auto",
  },
  briefCard: {
    marginHorizontal: 8,
    marginTop: 10,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 18,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  briefText: {
    fontSize: 13.5,
    lineHeight: 19,
    color: HISTORY_COLORS.muted,
  },
  refreshBanner: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 8,
    marginBottom: 6,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "#FBEEEF",
  },
  refreshBannerText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    color: HISTORY_COLORS.inkSoft,
  },
  bannerRetry: {
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  bannerRetryLabel: {
    fontSize: 12.5,
    fontWeight: "700",
    color: HISTORY_COLORS.accentDark,
  },
  pressed: {
    opacity: 0.78,
  },
});
