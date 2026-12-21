import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import {
  canGoToNewerWeek,
  canGoToOlderWeek,
  getDayDate,
  getWeekDays,
  shiftDayOffsetByWeek,
} from "../historyDate";
import { HISTORY_COLORS } from "../theme";

type HistoryWeekStripProps = {
  dayOffset: number;
  onChangeDay: (dayOffset: number) => void;
};

/**
 * One week of dates with arrows to move between weeks. Today, the selected
 * day and days outside the 30-day retention window are all distinguishable
 * without color alone (filled pill, dot, muted text, accessibility state).
 */
export function HistoryWeekStrip({ dayOffset, onChangeDay }: HistoryWeekStripProps) {
  const now = new Date();
  const selectedDate = getDayDate(dayOffset, now);
  const cells = getWeekDays(selectedDate, now);
  const canGoOlder = canGoToOlderWeek(selectedDate, now);
  const canGoNewer = canGoToNewerWeek(selectedDate, now);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Previous week"
        accessibilityState={{ disabled: !canGoOlder }}
        disabled={!canGoOlder}
        hitSlop={6}
        onPress={() => onChangeDay(shiftDayOffsetByWeek(dayOffset, "older"))}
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

      <View style={styles.days}>
        {cells.map((cell) => {
          const date = cell.date;
          const label = date.toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long",
          });
          return (
            <Pressable
              key={date.toISOString()}
              accessibilityRole="button"
              accessibilityLabel={`${cell.isToday ? "Today, " : ""}${label}`}
              accessibilityState={{ selected: cell.isSelected, disabled: cell.disabled }}
              disabled={cell.disabled}
              onPress={() => {
                if (cell.dayOffset != null) onChangeDay(cell.dayOffset);
              }}
              style={({ pressed }) => [
                styles.day,
                cell.isSelected && styles.daySelected,
                !cell.isSelected && cell.isToday && styles.dayToday,
                cell.disabled && styles.dayDisabled,
                pressed && !cell.disabled && !cell.isSelected && styles.dayPressed,
              ]}
            >
              <Text
                style={[
                  styles.weekday,
                  cell.isSelected && styles.weekdaySelected,
                  cell.disabled && !cell.isSelected && styles.textDisabled,
                ]}
                allowFontScaling={false}
              >
                {cell.weekday}
              </Text>
              <Text
                style={[
                  styles.dayNumber,
                  cell.isToday && !cell.isSelected && styles.dayNumberToday,
                  cell.isSelected && styles.dayNumberSelected,
                  cell.disabled && !cell.isSelected && styles.textDisabled,
                ]}
                allowFontScaling={false}
              >
                {cell.dayNumber}
              </Text>
              {cell.isToday && !cell.isSelected ? <View style={styles.todayDot} /> : null}
            </Pressable>
          );
        })}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Next week"
        accessibilityState={{ disabled: !canGoNewer }}
        disabled={!canGoNewer}
        hitSlop={6}
        onPress={() => onChangeDay(shiftDayOffsetByWeek(dayOffset, "newer"))}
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
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  day: {
    width: 38,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 2,
  },
  daySelected: {
    backgroundColor: HISTORY_COLORS.accent,
    shadowColor: HISTORY_COLORS.accentDark,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  dayToday: {
    backgroundColor: "transparent",
  },
  dayPressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  dayDisabled: {
    opacity: 0.45,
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
  textDisabled: {
    color: HISTORY_COLORS.faint,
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
