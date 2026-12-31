import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, { Circle, G, Path } from "react-native-svg";

import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import { formatDurationMs, type PlaceActivityStats } from "./activityInsights";

const SLICE_COLORS = [
  "#7C3AED", // Purple
  "#10B981", // Emerald
  "#2563EB", // Blue
  "#F59E0B", // Amber
  "#EC4899", // Pink
  "#06B6D4", // Cyan
];
const OTHER_COLOR = "#9CA3AF";
const MAX_NAMED_SLICES = 5;

const CHART_SIZE = 132;
const CENTER = CHART_SIZE / 2;
const OUTER_RADIUS = 56;
const INNER_RADIUS = 36;
const SELECTED_EXPAND = 4;

type PieSlice = {
  key: string;
  label: string;
  value: number;
  percent: number;
  color: string;
  startAngle: number;
  endAngle: number;
  place: PlaceActivityStats | null;
};

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function donutSlicePath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const outerStart = polarToCartesian(cx, cy, outerR, endAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, startAngle);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);
  const innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
  const largeArcFlag = endAngle - startAngle > 180 ? "1" : "0";

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerR} ${outerR} 0 ${largeArcFlag} 0 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerStart.x} ${innerStart.y}`,
    `A ${innerR} ${innerR} 0 ${largeArcFlag} 1 ${innerEnd.x} ${innerEnd.y}`,
    "Z",
  ].join(" ");
}

type PlacesPieChartProps = {
  places: PlaceActivityStats[];
  onOpenPlace: (placeId: string, placeName: string) => void;
  onSeeAll?: () => void;
};

export function PlacesPieChart({
  places,
  onOpenPlace,
  onSeeAll,
}: PlacesPieChartProps) {
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);

  const activePlaces = React.useMemo(
    () =>
      places
        .filter((p) => p.arrivals + p.departures + p.sos > 0)
        .sort(
          (a, b) =>
            b.arrivals + b.departures + b.sos - (a.arrivals + a.departures + a.sos),
        ),
    [places],
  );

  const totalEvents = React.useMemo(
    () =>
      activePlaces.reduce(
        (sum, p) => sum + p.arrivals + p.departures + p.sos,
        0,
      ),
    [activePlaces],
  );

  const slices = React.useMemo<PieSlice[]>(() => {
    if (totalEvents <= 0) return [];
    const grouped: {
      key: string;
      label: string;
      value: number;
      color: string;
      place: PlaceActivityStats | null;
    }[] = [];

    const head =
      activePlaces.length > MAX_NAMED_SLICES + 1
        ? activePlaces.slice(0, MAX_NAMED_SLICES)
        : activePlaces;
    const tail =
      activePlaces.length > MAX_NAMED_SLICES + 1
        ? activePlaces.slice(MAX_NAMED_SLICES)
        : [];

    head.forEach((p, idx) => {
      grouped.push({
        key: p.placeId,
        label: p.placeName,
        value: p.arrivals + p.departures + p.sos,
        color: SLICE_COLORS[idx % SLICE_COLORS.length],
        place: p,
      });
    });

    if (tail.length > 0) {
      const otherVal = tail.reduce(
        (sum, p) => sum + p.arrivals + p.departures + p.sos,
        0,
      );
      if (otherVal > 0) {
        grouped.push({
          key: "__other__",
          label: `Other (${tail.length})`,
          value: otherVal,
          color: OTHER_COLOR,
          place: null,
        });
      }
    }

    let cursor = 0;
    return grouped.map((item) => {
      const sweep = (item.value / totalEvents) * 360;
      const startAngle = cursor;
      const endAngle = cursor + sweep;
      cursor = endAngle;
      return {
        ...item,
        percent: Math.round((item.value / totalEvents) * 100),
        startAngle,
        endAngle,
      };
    });
  }, [activePlaces, totalEvents]);

  if (slices.length === 0) return null;

  const selectedSlice =
    selectedKey != null ? slices.find((s) => s.key === selectedKey) ?? null : null;

  const handleToggle = (key: string) => {
    setSelectedKey((prev) => (prev === key ? null : key));
  };

  const singleSlice = slices.length === 1;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleCol}>
          <Text style={styles.title}>Activity by place</Text>
          <Text style={styles.subtitle}>Tap a slice or place to inspect</Text>
        </View>
        {onSeeAll && activePlaces.length > MAX_NAMED_SLICES + 1 ? (
          <TouchableOpacity activeOpacity={0.72} onPress={onSeeAll}>
            <Text style={styles.seeAll}>See all ›</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.chartBody}>
        {/* Interactive Donut Chart */}
        <View style={styles.donutWrap}>
          <Svg width={CHART_SIZE} height={CHART_SIZE}>
            <G>
              {singleSlice ? (
                <Circle
                  cx={CENTER}
                  cy={CENTER}
                  r={(OUTER_RADIUS + INNER_RADIUS) / 2}
                  stroke={slices[0].color}
                  strokeWidth={OUTER_RADIUS - INNER_RADIUS}
                  fill="none"
                  onPress={() => handleToggle(slices[0].key)}
                />
              ) : (
                slices.map((slice) => {
                  const isSelected = selectedSlice?.key === slice.key;
                  const outerR = isSelected
                    ? OUTER_RADIUS + SELECTED_EXPAND
                    : OUTER_RADIUS;
                  // Keep at least a tiny visual gap between slices.
                  const pad = slices.length > 1 ? 0.9 : 0;
                  const start = slice.startAngle + pad;
                  const end = Math.max(start + 0.5, slice.endAngle - pad);
                  const dimmed = selectedSlice != null && !isSelected;

                  return (
                    <Path
                      key={slice.key}
                      d={donutSlicePath(
                        CENTER,
                        CENTER,
                        outerR,
                        INNER_RADIUS,
                        start,
                        end,
                      )}
                      fill={slice.color}
                      fillOpacity={dimmed ? 0.35 : 1}
                      onPress={() => handleToggle(slice.key)}
                    />
                  );
                })
              )}
            </G>
          </Svg>

          {/* Center label */}
          <View style={styles.centerOverlay} pointerEvents="none">
            {selectedSlice ? (
              <>
                <Text style={styles.centerValue}>{selectedSlice.percent}%</Text>
                <Text style={styles.centerLabel} numberOfLines={1}>
                  {selectedSlice.label}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.centerValue}>{totalEvents}</Text>
                <Text style={styles.centerLabel}>
                  {activePlaces.length === 1
                    ? "1 place"
                    : `${activePlaces.length} places`}
                </Text>
              </>
            )}
          </View>
        </View>

        {/* Legend list */}
        <View style={styles.legend}>
          {slices.map((slice) => {
            const isSelected = selectedSlice?.key === slice.key;
            return (
              <TouchableOpacity
                key={slice.key}
                style={[styles.legendRow, isSelected && styles.legendRowSelected]}
                activeOpacity={0.72}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${slice.label}, ${slice.percent}%`}
                onPress={() => handleToggle(slice.key)}
              >
                <View style={[styles.dot, { backgroundColor: slice.color }]} />
                <Text
                  style={[styles.legendName, isSelected && styles.legendNameSelected]}
                  numberOfLines={1}
                >
                  {slice.label}
                </Text>
                <Text
                  style={[styles.legendPct, isSelected && styles.legendPctSelected]}
                >
                  {slice.percent}%
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Selected place breakdown + jump to Place insights */}
      {selectedSlice ? (
        <View style={styles.detailBox}>
          <View style={styles.detailText}>
            <Text style={styles.detailTitle} numberOfLines={1}>
              {selectedSlice.label} · {selectedSlice.value} events
            </Text>
            {selectedSlice.place ? (
              <Text style={styles.detailMeta} numberOfLines={1}>
                {selectedSlice.place.arrivals} arrivals ·{" "}
                {selectedSlice.place.departures} left
                {selectedSlice.place.totalDwellMs > 0
                  ? ` · ${formatDurationMs(selectedSlice.place.totalDwellMs)} total`
                  : ""}
                {selectedSlice.place.sos > 0 ? (
                  <Text style={styles.detailSos}>
                    {" "}
                    · {selectedSlice.place.sos} SOS
                  </Text>
                ) : null}
              </Text>
            ) : (
              <Text style={styles.detailMeta}>
                Combined total across smaller places
              </Text>
            )}
          </View>
          {selectedSlice.place ? (
            <TouchableOpacity
              style={styles.openBtn}
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityLabel={`Open ${selectedSlice.place.placeName} insights`}
              onPress={() =>
                onOpenPlace(
                  selectedSlice.place!.placeId,
                  selectedSlice.place!.placeName,
                )
              }
            >
              <Text style={styles.openBtnText}>Open</Text>
              <Ionicons name="chevron-forward" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          ) : onSeeAll ? (
            <TouchableOpacity
              style={styles.openBtn}
              activeOpacity={0.78}
              onPress={onSeeAll}
            >
              <Text style={styles.openBtnText}>View all</Text>
              <Ionicons name="chevron-forward" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  titleCol: {
    flexShrink: 1,
    gap: 1,
  },
  title: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  subtitle: {
    fontSize: 11,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
  },
  seeAll: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  chartBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  donutWrap: {
    width: CHART_SIZE,
    height: CHART_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  centerOverlay: {
    position: "absolute",
    width: INNER_RADIUS * 2 - 8,
    alignItems: "center",
    justifyContent: "center",
  },
  centerValue: {
    fontSize: 20,
    fontWeight: "800",
    color: GLASS_INK,
    fontVariant: ["tabular-nums"],
  },
  centerLabel: {
    fontSize: 10,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 1,
    textAlign: "center",
  },
  legend: {
    flex: 1,
    gap: 4,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  legendRowSelected: {
    backgroundColor: "#F5F2FC",
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  legendName: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  legendNameSelected: {
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  legendPct: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    fontVariant: ["tabular-nums"],
  },
  legendPctSelected: {
    color: GLASS_PURPLE,
  },
  detailBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#F5F2FC",
  },
  detailText: {
    flex: 1,
    minWidth: 0,
  },
  detailTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
  },
  detailMeta: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  detailSos: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  openBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: GLASS_PURPLE,
  },
  openBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
  },
});
