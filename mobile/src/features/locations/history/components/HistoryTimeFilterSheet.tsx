import React, { useEffect, useRef, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";

import { formatDayDate } from "../historyDate";
import {
  MINUTES_PER_DAY,
  TIME_FILTER_STEP_MINUTES,
  formatDayMinutes,
  formatTimeFilterLabel,
  normalizeTimeFilter,
  type HistoryTimeFilter,
} from "../historyTimeFilter";
import { HISTORY_COLORS, sheetShadow } from "../theme";

const OPTIONS: number[] = Array.from(
  { length: MINUTES_PER_DAY / TIME_FILTER_STEP_MINUTES + 1 },
  (_, index) => index * TIME_FILTER_STEP_MINUTES,
);
const START_OPTIONS = OPTIONS.filter((minutes) => minutes < MINUTES_PER_DAY);
const END_OPTIONS = OPTIONS.filter((minutes) => minutes > 0);

const OPTION_WIDTH = 86;

type TimeOptionRowProps = {
  options: number[];
  selected: number;
  onSelect: (minutes: number) => void;
};

function TimeOptionRow({ options, selected, onSelect }: TimeOptionRowProps) {
  const listRef = useRef<FlatList<number>>(null);
  const [ready, setReady] = useState(false);
  const selectedIndex = Math.max(0, options.indexOf(selected));

  useEffect(() => {
    if (!ready) return undefined;
    const timer = setTimeout(() => {
      listRef.current?.scrollToIndex({
        index: selectedIndex,
        viewPosition: 0.5,
        animated: true,
      });
    }, 20);
    return () => clearTimeout(timer);
  }, [ready, selectedIndex]);

  const renderItem = ({ item }: ListRenderItemInfo<number>) => {
    const isSelected = item === selected;
    const label = formatDayMinutes(item);
    return (
      <View style={styles.optionCell}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}${isSelected ? ", selected" : ""}`}
          accessibilityState={{ selected: isSelected }}
          onPress={() => onSelect(item)}
          style={({ pressed }) => [
            styles.option,
            isSelected && styles.optionSelected,
            pressed && !isSelected && styles.optionPressed,
          ]}
        >
          <Text
            style={[styles.optionLabel, isSelected && styles.optionLabelSelected]}
            allowFontScaling={false}
          >
            {label}
          </Text>
        </Pressable>
      </View>
    );
  };

  return (
    <FlatList
      ref={listRef}
      data={options}
      horizontal
      keyExtractor={(item) => String(item)}
      renderItem={renderItem}
      getItemLayout={(_, index) => ({
        length: OPTION_WIDTH,
        offset: OPTION_WIDTH * index,
        index,
      })}
      initialScrollIndex={selectedIndex}
      onLayout={() => setReady(true)}
      showsHorizontalScrollIndicator={false}
      overScrollMode="never"
      bounces={false}
      style={styles.optionsList}
      contentContainerStyle={styles.optionsContent}
    />
  );
}

type PanelProps = {
  dayOffset: number;
  filter: HistoryTimeFilter | null;
  initialRange: HistoryTimeFilter;
  onApply: (filter: HistoryTimeFilter | null) => void;
  onClose: () => void;
};

function HistoryTimeFilterPanel({
  dayOffset,
  filter,
  initialRange,
  onApply,
  onClose,
}: PanelProps) {
  const insets = useSafeAreaInsets();
  const fallbackRange = normalizeTimeFilter(initialRange) ?? {
    startMinutes: 9 * 60,
    endMinutes: 17 * 60,
  };
  const initial = normalizeTimeFilter(filter) ?? fallbackRange;
  const [startMinutes, setStartMinutes] = useState(initial.startMinutes);
  const [endMinutes, setEndMinutes] = useState(initial.endMinutes);

  const handleSelectStart = (minutes: number) => {
    setStartMinutes(minutes);
    setEndMinutes((current) =>
      current <= minutes
        ? Math.min(MINUTES_PER_DAY, minutes + TIME_FILTER_STEP_MINUTES)
        : current,
    );
  };
  const handleSelectEnd = (minutes: number) => {
    setEndMinutes(minutes);
    setStartMinutes((current) =>
      current >= minutes
        ? Math.max(0, minutes - TIME_FILTER_STEP_MINUTES)
        : current,
    );
  };

  return (
    <View style={[styles.panel, { paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.handle} />

      <View style={styles.titleRow}>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>Filter by time</Text>
          <Text style={styles.subtitle}>{formatDayDate(dayOffset)}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close time filter"
          hitSlop={6}
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={18} color={HISTORY_COLORS.ink} />
        </Pressable>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>From</Text>
          <Text style={styles.sectionValue}>{formatDayMinutes(startMinutes)}</Text>
        </View>
        <TimeOptionRow
          options={START_OPTIONS}
          selected={startMinutes}
          onSelect={handleSelectStart}
        />
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>To</Text>
          <Text style={styles.sectionValue}>{formatDayMinutes(endMinutes)}</Text>
        </View>
        <TimeOptionRow
          options={END_OPTIONS}
          selected={endMinutes}
          onSelect={handleSelectEnd}
        />
      </View>

      <Text style={styles.rangePreview}>
        Showing {formatTimeFilterLabel({ startMinutes, endMinutes })}
      </Text>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => onApply(null)}
          style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryButtonLabel}>Whole day</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            onApply(normalizeTimeFilter({ startMinutes, endMinutes }))
          }
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.primaryButtonLabel}>Apply</Text>
        </Pressable>
      </View>
    </View>
  );
}

type HistoryTimeFilterSheetProps = {
  visible: boolean;
  dayOffset: number;
  filter: HistoryTimeFilter | null;
  initialRange: HistoryTimeFilter;
  onApply: (filter: HistoryTimeFilter | null) => void;
  onClose: () => void;
};

/** Bottom-sheet time-range picker for filtering one day of history. */
export function HistoryTimeFilterSheet({
  visible,
  dayOffset,
  filter,
  initialRange,
  onApply,
  onClose,
}: HistoryTimeFilterSheetProps) {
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
          accessibilityRole="button"
          accessibilityLabel="Close time filter"
        />
        {visible ? (
          <HistoryTimeFilterPanel
            key={`time-filter-${dayOffset}-${filter?.startMinutes ?? "all"}-${
              filter?.endMinutes ?? "all"
            }`}
            dayOffset={dayOffset}
            filter={filter}
            initialRange={initialRange}
            onApply={onApply}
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
  section: {
    marginTop: 16,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    color: HISTORY_COLORS.muted,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  sectionValue: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "700",
    color: HISTORY_COLORS.accentDark,
    fontVariant: ["tabular-nums"],
  },
  optionsList: {
    height: 48,
    marginHorizontal: -18,
  },
  optionsContent: {
    paddingHorizontal: 12,
    alignItems: "center",
  },
  optionCell: {
    width: OPTION_WIDTH,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  option: {
    width: OPTION_WIDTH - 8,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  optionSelected: {
    backgroundColor: HISTORY_COLORS.accent,
  },
  optionPressed: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  optionLabel: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: "600",
    color: HISTORY_COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  optionLabelSelected: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  rangePreview: {
    marginTop: 16,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "600",
    color: HISTORY_COLORS.inkSoft,
    textAlign: "center",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 14,
  },
  primaryButton: {
    flex: 1,
    height: 46,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  secondaryButton: {
    flex: 1,
    height: 46,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
  },
  pressed: {
    opacity: 0.78,
  },
});
