import React, { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";

import {
  MAX_HISTORY_DAY_OFFSET,
  formatMonthHeading,
  getDayDate,
  getMonthGrid,
  startOfLocalDay,
} from "../historyDate";
import { HISTORY_COLORS, sheetShadow } from "../theme";

const WEEKDAY_HEADERS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

type PanelProps = {
  dayOffset: number;
  onSelect: (dayOffset: number) => void;
  onClose: () => void;
};

/**
 * Mounted only while the picker is open, so the visible month always starts
 * on the selected day's month without syncing state inside an effect.
 */
function HistoryDatePickerPanel({ dayOffset, onSelect, onClose }: PanelProps) {
  const insets = useSafeAreaInsets();
  const [monthStart, setMonthStart] = useState(() =>
    startOfMonth(getDayDate(dayOffset)),
  );

  const now = new Date();
  const today = startOfLocalDay(now);
  const todayMonthStart = startOfMonth(today);
  const earliestMonthStart = startOfMonth(getDayDate(MAX_HISTORY_DAY_OFFSET, now));
  const cells = getMonthGrid(monthStart, dayOffset, now);

  const canGoPrevious = monthStart.getTime() > earliestMonthStart.getTime();
  const canGoNext = monthStart.getTime() < todayMonthStart.getTime();

  const choose = (offset: number) => {
    onSelect(offset);
    onClose();
  };

  return (
    <View style={[styles.panel, { paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.handle} />

      <View style={styles.titleRow}>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>Choose a day</Text>
          <Text style={styles.subtitle}>History from the last 30 days</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close date picker"
          hitSlop={6}
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={18} color={HISTORY_COLORS.ink} />
        </Pressable>
      </View>

      <View style={styles.monthRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          accessibilityState={{ disabled: !canGoPrevious }}
          disabled={!canGoPrevious}
          onPress={() => setMonthStart((current) => addMonths(current, -1))}
          style={({ pressed }) => [
            styles.monthArrow,
            !canGoPrevious && styles.arrowDisabled,
            pressed && canGoPrevious && styles.pressed,
          ]}
        >
          <Ionicons
            name="chevron-back"
            size={18}
            color={canGoPrevious ? HISTORY_COLORS.ink : HISTORY_COLORS.faint}
          />
        </Pressable>
        <Text style={styles.monthLabel}>{formatMonthHeading(monthStart)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          accessibilityState={{ disabled: !canGoNext }}
          disabled={!canGoNext}
          onPress={() => setMonthStart((current) => addMonths(current, 1))}
          style={({ pressed }) => [
            styles.monthArrow,
            !canGoNext && styles.arrowDisabled,
            pressed && canGoNext && styles.pressed,
          ]}
        >
          <Ionicons
            name="chevron-forward"
            size={18}
            color={canGoNext ? HISTORY_COLORS.ink : HISTORY_COLORS.faint}
          />
        </Pressable>
      </View>

      <View style={styles.weekHeaderRow}>
        {WEEKDAY_HEADERS.map((label) => (
          <Text key={label} style={styles.weekHeaderCell} allowFontScaling={false}>
            {label}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((cell) => {
          if (!cell.date || cell.dayNumber == null) {
            return <View key={cell.key} style={styles.gridCell} />;
          }
          const disabled = cell.dayOffset == null;
          const date = cell.date;
          return (
            <View key={cell.key} style={styles.gridCell}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${cell.isToday ? "Today, " : ""}${date.toLocaleDateString(
                  undefined,
                  { weekday: "long", day: "numeric", month: "long" },
                )}`}
                accessibilityState={{ selected: cell.isSelected, disabled }}
                disabled={disabled}
                onPress={() => {
                  if (cell.dayOffset != null) choose(cell.dayOffset);
                }}
                style={({ pressed }) => [
                  styles.dayButton,
                  cell.isToday && !cell.isSelected && styles.dayButtonToday,
                  cell.isSelected && styles.dayButtonSelected,
                  disabled && styles.dayButtonDisabled,
                  pressed && !disabled && !cell.isSelected && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.dayText,
                    cell.isToday && !cell.isSelected && styles.dayTextToday,
                    cell.isSelected && styles.dayTextSelected,
                  ]}
                  allowFontScaling={false}
                >
                  {cell.dayNumber}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <View style={styles.quickRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => choose(1)}
          style={({ pressed }) => [styles.quickButton, pressed && styles.pressed]}
        >
          <Text style={styles.quickLabel}>Yesterday</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => choose(0)}
          style={({ pressed }) => [
            styles.quickButton,
            styles.quickButtonPrimary,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.quickLabel, styles.quickLabelPrimary]}>Today</Text>
        </Pressable>
      </View>
    </View>
  );
}

type HistoryDatePickerProps = {
  visible: boolean;
  dayOffset: number;
  onSelect: (dayOffset: number) => void;
  onClose: () => void;
};

/** Bottom-sheet calendar limited to the 30-day history retention window. */
export function HistoryDatePicker({
  visible,
  dayOffset,
  onSelect,
  onClose,
}: HistoryDatePickerProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close date picker"
          accessibilityRole="button"
        />
        {visible ? (
          <HistoryDatePickerPanel
            key={`picker-${dayOffset}`}
            dayOffset={dayOffset}
            onSelect={onSelect}
            onClose={onClose}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(15, 9, 30, 0.38)",
  },
  panel: {
    backgroundColor: HISTORY_COLORS.sheet,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 10,
    ...sheetShadow,
  },
  handle: {
    alignSelf: "center",
    width: 38,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D6CDE8",
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  titleBlock: {
    flex: 1,
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: "700",
    letterSpacing: -0.2,
    color: HISTORY_COLORS.ink,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: HISTORY_COLORS.muted,
    marginTop: 1,
  },
  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  monthRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
  },
  monthArrow: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  arrowDisabled: {
    opacity: 0.45,
  },
  monthLabel: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  weekHeaderRow: {
    flexDirection: "row",
    marginTop: 8,
    marginBottom: 4,
  },
  weekHeaderCell: {
    width: "14.2857%",
    textAlign: "center",
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  gridCell: {
    width: "14.2857%",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 3,
  },
  dayButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  dayButtonToday: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  dayButtonSelected: {
    backgroundColor: HISTORY_COLORS.accent,
  },
  dayButtonDisabled: {
    opacity: 0.28,
  },
  dayText: {
    fontSize: 15,
    lineHeight: 19,
    fontWeight: "600",
    color: HISTORY_COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  dayTextToday: {
    color: HISTORY_COLORS.accentDark,
    fontWeight: "700",
  },
  dayTextSelected: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  quickRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  quickButton: {
    flex: 1,
    height: 46,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  quickButtonPrimary: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  quickLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  quickLabelPrimary: {
    color: HISTORY_COLORS.accentDark,
  },
  pressed: {
    opacity: 0.78,
  },
});
