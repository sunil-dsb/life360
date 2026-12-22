import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import {
  MAX_HISTORY_DAY_OFFSET,
  canGoToNewerDay,
  canGoToOlderDay,
  clampDayOffset,
  getHistoryDayCells,
  startOfLocalDay,
  stepDayOffset,
  type HistoryDayCell,
} from "../historyDate";
import { HISTORY_COLORS } from "../theme";

const CELL_WIDTH = 46;
const LIST_PADDING = 4;

type HistoryDateStripProps = {
  dayOffset: number;
  onChangeDay: (dayOffset: number) => void;
};

/**
 * Horizontally scrollable 30-day strip. Tapping a date selects it; the
 * previous/next arrows step one day at a time and scroll the strip so the
 * selected date stays centered.
 */
export function HistoryDateStrip({ dayOffset, onChangeDay }: HistoryDateStripProps) {
  const reduceMotion = useReduceMotionEnabled();
  const listRef = useRef<FlatList<HistoryDayCell>>(null);
  const hasScrolledRef = useRef(false);
  const [listReady, setListReady] = useState(false);

  const todayStart = startOfLocalDay().getTime();
  const cells = useMemo(
    () => getHistoryDayCells(dayOffset, new Date(todayStart)),
    [dayOffset, todayStart],
  );
  const selectedIndex = MAX_HISTORY_DAY_OFFSET - clampDayOffset(dayOffset);
  const canGoOlder = canGoToOlderDay(dayOffset);
  const canGoNewer = canGoToNewerDay(dayOffset);

  useEffect(() => {
    if (!listReady) return undefined;
    const timer = setTimeout(() => {
      if (selectedIndex < 0 || selectedIndex >= cells.length) return;
      listRef.current?.scrollToIndex({
        index: selectedIndex,
        viewPosition: 0.5,
        animated: hasScrolledRef.current && !reduceMotion,
      });
      hasScrolledRef.current = true;
    }, 40);
    return () => clearTimeout(timer);
  }, [cells.length, listReady, reduceMotion, selectedIndex]);

  const handleListLayout = useCallback(() => setListReady(true), []);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HistoryDayCell>) => {
      const label = item.date.toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
      });
      return (
        <View style={styles.cell}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.isToday ? "Today, " : ""}${label}`}
            accessibilityState={{ selected: item.isSelected }}
            onPress={() => onChangeDay(item.dayOffset)}
            style={({ pressed }) => [
              styles.day,
              item.isSelected && styles.daySelected,
              !item.isSelected && item.isToday && styles.dayToday,
              pressed && !item.isSelected && styles.dayPressed,
            ]}
          >
            <Text
              style={[
                styles.weekday,
                item.isSelected && styles.weekdaySelected,
              ]}
              allowFontScaling={false}
            >
              {item.weekday}
            </Text>
            <Text
              style={[
                styles.dayNumber,
                item.isToday && !item.isSelected && styles.dayNumberToday,
                item.isSelected && styles.dayNumberSelected,
              ]}
              allowFontScaling={false}
            >
              {item.dayNumber}
            </Text>
            {item.isToday && !item.isSelected ? <View style={styles.todayDot} /> : null}
          </Pressable>
        </View>
      );
    },
    [onChangeDay],
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<HistoryDayCell> | null | undefined, index: number) => ({
      length: CELL_WIDTH,
      offset: LIST_PADDING + CELL_WIDTH * index,
      index,
    }),
    [],
  );

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Previous day"
        accessibilityState={{ disabled: !canGoOlder }}
        disabled={!canGoOlder}
        hitSlop={6}
        onPress={() => onChangeDay(stepDayOffset(dayOffset, "older"))}
        style={({ pressed }) => [
          styles.arrow,
          !canGoOlder && styles.arrowDisabled,
          pressed && canGoOlder && styles.arrowPressed,
        ]}
      >
        <Ionicons
          name="chevron-back"
          size={18}
          color={canGoOlder ? HISTORY_COLORS.ink : HISTORY_COLORS.faint}
        />
      </Pressable>

      <FlatList
        ref={listRef}
        data={cells}
        horizontal
        keyExtractor={(item) => item.date.toISOString()}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        initialScrollIndex={selectedIndex}
        onLayout={handleListLayout}
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        bounces={false}
        style={styles.days}
        contentContainerStyle={styles.daysContent}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Next day"
        accessibilityState={{ disabled: !canGoNewer }}
        disabled={!canGoNewer}
        hitSlop={6}
        onPress={() => onChangeDay(stepDayOffset(dayOffset, "newer"))}
        style={({ pressed }) => [
          styles.arrow,
          !canGoNewer && styles.arrowDisabled,
          pressed && canGoNewer && styles.arrowPressed,
        ]}
      >
        <Ionicons
          name="chevron-forward"
          size={18}
          color={canGoNewer ? HISTORY_COLORS.ink : HISTORY_COLORS.faint}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    height: 52,
  },
  arrow: {
    width: 30,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  arrowPressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  arrowDisabled: {
    opacity: 0.55,
  },
  days: {
    flex: 1,
    height: 52,
  },
  daysContent: {
    paddingHorizontal: LIST_PADDING,
    alignItems: "center",
  },
  cell: {
    width: CELL_WIDTH,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  day: {
    width: 40,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 2,
  },
  daySelected: {
    backgroundColor: HISTORY_COLORS.accent,
  },
  dayToday: {
    backgroundColor: "transparent",
  },
  dayPressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  weekday: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
    letterSpacing: 0.1,
  },
  weekdaySelected: {
    color: "rgba(255, 255, 255, 0.82)",
  },
  dayNumber: {
    fontSize: 15.5,
    lineHeight: 19,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    fontVariant: ["tabular-nums"],
    marginTop: 1,
  },
  dayNumberToday: {
    color: HISTORY_COLORS.accent,
  },
  dayNumberSelected: {
    color: "#FFFFFF",
  },
  todayDot: {
    position: "absolute",
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: HISTORY_COLORS.accent,
  },
});
