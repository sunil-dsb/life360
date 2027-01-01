import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import type { HistoryPinData } from "../historyPins";
import { PIN_ART } from "../pinArt";
import { HISTORY_COLORS } from "../theme";
import { TIME_OF_DAY, TIME_OF_DAY_ORDER } from "../timeOfDay";

type HistoryPinLegendProps = {
  pinData: HistoryPinData;
};

/**
 * Decodes the map's pin colors and reports the day's pin/point totals.
 * Rendered inside the sheet header so it stays visible at every snap point.
 */
export function HistoryPinLegend({ pinData }: HistoryPinLegendProps) {
  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <Text style={styles.title}>Pin color = time of day</Text>
        <Text style={styles.count}>
          {pinData.pinCount} {pinData.pinCount === 1 ? "pin" : "pins"} ·{" "}
          {pinData.totalPoints}{" "}
          {pinData.totalPoints === 1 ? "point" : "points"}
        </Text>
      </View>
      <View style={styles.grid}>
        {TIME_OF_DAY_ORDER.map((key) => {
          const def = TIME_OF_DAY[key];
          return (
            <View
              key={key}
              style={styles.item}
              accessible
              accessibilityLabel={`${def.label}, ${def.rangeLabel}`}
            >
              <Image
                source={PIN_ART[key]}
                style={styles.pin}
                resizeMode="contain"
                accessible={false}
              />
              <View style={styles.itemText}>
                <Text style={[styles.label, { color: def.ink }]}>{def.label}</Text>
                <Text style={styles.range}>{def.rangeLabel}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** Same footprint as the legend, shown while the day is loading. */
export function HistoryPinLegendSkeleton() {
  return (
    <View style={styles.wrap} accessibilityElementsHidden>
      <View style={styles.topRow}>
        <View style={[styles.skeletonBar, { width: 124, height: 11 }]} />
        <View style={[styles.skeletonBar, { width: 74, height: 10 }]} />
      </View>
      <View style={styles.grid}>
        {TIME_OF_DAY_ORDER.map((key) => (
          <View key={key} style={styles.item}>
            <View style={styles.skeletonPin} />
            <View style={styles.itemText}>
              <View style={[styles.skeletonBar, { width: 48, height: 10 }]} />
              <View
                style={[styles.skeletonBar, { width: 64, height: 8, marginTop: 4 }]}
              />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 8,
    marginHorizontal: 2,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 11,
    borderRadius: 16,
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 9,
  },
  title: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    letterSpacing: 0.1,
  },
  count: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "600",
    color: HISTORY_COLORS.muted,
    fontVariant: ["tabular-nums"],
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: 8,
  },
  item: {
    width: "50%",
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 6,
  },
  pin: {
    width: 17,
    height: 22,
    marginRight: 7,
  },
  itemText: {
    flex: 1,
  },
  label: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: "700",
  },
  range: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "500",
    color: HISTORY_COLORS.muted,
    marginTop: 1,
  },
  skeletonBar: {
    borderRadius: 5,
    backgroundColor: "#E4DDF0",
  },
  skeletonPin: {
    width: 17,
    height: 22,
    marginRight: 7,
    borderRadius: 6,
    backgroundColor: "#E4DDF0",
  },
});
