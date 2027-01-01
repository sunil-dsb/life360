import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

import type { MemberPresence } from "@/features/locations/types";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import {
  formatDurationMs,
  type ActivityVisit,
} from "./activityInsights";
import type { ServerLastEvent, ServerVisitorStats } from "./insightsSummary";
import { AnimatedBar } from "./AnimatedBar";

export type PlaceDayPart = {
  id: "morning" | "afternoon" | "evening" | "night";
  label: string;
  range: string;
  icon: keyof typeof Ionicons.glyphMap;
  arrived: number;
  left: number;
  count: number;
};

const MAX_RECENT_VISITS = 8;

function initials(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function startOfLocalDayMs(iso: string): number {
  const d = new Date(iso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function shortDay(iso: string): string {
  const todayMs = new Date().setHours(0, 0, 0, 0);
  const diffDays = Math.round((todayMs - startOfLocalDayMs(iso)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

function BusyPeriodRow({
  bucket,
  maxCount,
  isPeak,
}: {
  bucket: PlaceDayPart;
  maxCount: number;
  isPeak: boolean;
}) {
  const [trackWidth, setTrackWidth] = React.useState(0);
  return (
    <View style={styles.dayPartRow}>
      <View style={[styles.dayPartIcon, isPeak && styles.dayPartIconPeak]}>
        <Ionicons
          name={bucket.icon}
          size={15}
          color={isPeak ? GLASS_PURPLE : GLASS_INK_MUTED}
        />
      </View>
      <View style={styles.dayPartLabelCol}>
        <Text style={[styles.dayPartLabel, isPeak && styles.dayPartLabelPeak]}>
          {bucket.label}
        </Text>
        <Text style={styles.dayPartRange}>{bucket.range}</Text>
      </View>
      <View
        style={styles.dayPartTrack}
        onLayout={(e) => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w !== trackWidth) setTrackWidth(w);
        }}
      >
        {trackWidth > 0 && bucket.count > 0 ? (
          <AnimatedBar
            orientation="horizontal"
            fraction={bucket.count / maxCount}
            basisPx={trackWidth}
            minPx={6}
            style={{
              height: "100%",
              borderRadius: 5,
              backgroundColor: isPeak ? GLASS_PURPLE : "rgba(124, 58, 237, 0.30)",
            }}
          />
        ) : null}
      </View>
      <View style={styles.dayPartCountCol}>
        <Text style={[styles.dayPartCount, isPeak && styles.dayPartCountPeak]}>
          {bucket.count}
        </Text>
        {bucket.count > 0 ? (
          <Text style={styles.dayPartSplit} numberOfLines={1}>
            {bucket.arrived} in · {bucket.left} out
          </Text>
        ) : null}
      </View>
    </View>
  );
}

type PlaceSummaryProps = {
  totalVisits: number;
  avgDwellMs: number | null;
  longestDwellMs: number | null;
  distinctMembers: number;
  sosTotal: number;
  sosActive: number;
  avgSosResolutionMs: number | null;
  recentVisits: ActivityVisit[];
  lastEvent: ServerLastEvent | null;
  hereNow: MemberPresence[];
  memberNameById: Map<string, string>;
  dayParts: PlaceDayPart[];
  dayPartsTotal: number;
  peakDayPart: PlaceDayPart | null;
  maxDayPart: number;
  dayPartsScopeLabel?: string | null;
  dayChartSlot?: React.ReactNode;
  onOpenMemberHistory: (userId: string, occurredAt: string) => void;
  onOpenLog: () => void;
};

/** Place-first Overview: live occupancy, visit stats, paired visit sessions, day chart, busiest time. */
export function PlaceSummarySection({
  totalVisits,
  avgDwellMs,
  longestDwellMs,
  distinctMembers,
  sosTotal,
  sosActive,
  avgSosResolutionMs,
  recentVisits: allRecentVisits,
  lastEvent,
  hereNow,
  memberNameById,
  dayParts,
  dayPartsTotal,
  peakDayPart,
  maxDayPart,
  dayPartsScopeLabel = null,
  dayChartSlot = null,
  onOpenMemberHistory,
  onOpenLog,
}: PlaceSummaryProps) {
  const hereNowUserIds = React.useMemo(
    () => new Set(hereNow.map((p) => p.userId)),
    [hereNow],
  );
  const latestVisitByUser = React.useMemo(() => {
    const map = new Map<string, ActivityVisit>();
    for (const v of allRecentVisits) {
      if (!map.has(v.userId)) map.set(v.userId, v);
    }
    return map;
  }, [allRecentVisits]);

  const recentVisits = allRecentVisits.slice(0, MAX_RECENT_VISITS);
  const hasMoreVisits =
    totalVisits > MAX_RECENT_VISITS || allRecentVisits.length > MAX_RECENT_VISITS;

  const metaLine = [
    longestDwellMs != null
      ? `Longest stay ${formatDurationMs(longestDwellMs)}`
      : null,
    distinctMembers > 0
      ? `${distinctMembers} ${distinctMembers === 1 ? "visitor" : "visitors"}`
      : null,
    avgSosResolutionMs != null
      ? `Avg SOS ${formatDurationMs(avgSosResolutionMs)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={styles.stack}>
      {/* Live Occupancy Hero */}
      <View
        style={[
          styles.heroCard,
          hereNow.length > 0 && styles.heroCardOccupied,
        ]}
      >
        {hereNow.length > 0 ? (
          <>
            <View style={styles.heroHeader}>
              <View style={styles.liveDot} />
              <Text style={styles.heroTitleOccupied}>
                Here now · {hereNow.length}
              </Text>
            </View>
            <View style={styles.heroPeopleList}>
              {hereNow.map((presence, idx) => {
                const name = memberNameById.get(presence.userId) ?? "Member";
                return (
                  <View key={presence.userId}>
                    {idx > 0 ? <View style={styles.heroDivider} /> : null}
                    <TouchableOpacity
                      style={styles.heroPersonRow}
                      activeOpacity={0.72}
                      onPress={() =>
                        onOpenMemberHistory(
                          presence.userId,
                          presence.since ?? new Date().toISOString(),
                        )
                      }
                    >
                      <View style={styles.heroAvatar}>
                        <Text style={styles.heroAvatarText}>{initials(name)}</Text>
                      </View>
                      <View style={styles.heroPersonBody}>
                        <Text style={styles.heroPersonName} numberOfLines={1}>
                          {name}
                        </Text>
                        <Text style={styles.heroPersonSub} numberOfLines={1}>
                          {presence.since
                            ? `Arrived ${formatClock(presence.since)}`
                            : "At this place"}
                        </Text>
                      </View>
                      <View style={styles.liveDurationPill}>
                        <Text style={styles.liveDurationText}>
                          {formatDurationMs(presence.durationMinutes * 60_000)}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </>
        ) : (
          <View style={styles.heroEmptyRow}>
            <View style={styles.heroEmptyIcon}>
              <Ionicons name="location-outline" size={18} color={GLASS_INK_MUTED} />
            </View>
            <View style={styles.heroPersonBody}>
              <Text style={styles.heroEmptyTitle}>No one here right now</Text>
              <Text style={styles.heroPersonSub} numberOfLines={1}>
                {lastEvent
                  ? `Last: ${lastEvent.actorName} ${
                      lastEvent.eventKind === "arrived"
                        ? "arrived"
                        : lastEvent.eventKind === "left"
                          ? "left"
                          : "sent SOS"
                    } ${shortDay(lastEvent.occurredAt).toLowerCase()} at ${formatClock(lastEvent.occurredAt)}`
                  : "No recent visits recorded."}
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Place-focused 3 stats: Visits, Avg stay, SOS */}
      <View style={styles.summaryCard}>
        <View style={styles.metricRow}>
          <View style={styles.metricTile}>
            <Text style={styles.metricValue}>{totalVisits}</Text>
            <View style={styles.metricLabelRow}>
              <View style={[styles.metricDot, styles.dotGreen]} />
              <Text style={styles.metricLabel}>Visits</Text>
            </View>
          </View>
          <View style={styles.metricTile}>
            <Text style={styles.metricValue}>
              {avgDwellMs != null ? formatDurationMs(avgDwellMs) : "-"}
            </Text>
            <View style={styles.metricLabelRow}>
              <View style={[styles.metricDot, styles.dotPurple]} />
              <Text style={styles.metricLabel}>Avg stay</Text>
            </View>
          </View>
          <View
            style={[
              styles.metricTile,
              sosActive > 0 && styles.metricTileAlert,
            ]}
          >
            <Text
              style={[
                styles.metricValue,
                sosActive > 0 && styles.metricValueAlert,
              ]}
            >
              {sosTotal}
            </Text>
            <View style={styles.metricLabelRow}>
              <View style={[styles.metricDot, styles.dotRed]} />
              <Text
                style={[
                  styles.metricLabel,
                  sosActive > 0 && styles.metricLabelAlert,
                ]}
              >
                SOS
              </Text>
            </View>
          </View>
        </View>
        {metaLine ? <Text style={styles.summaryMeta}>{metaLine}</Text> : null}
      </View>

      {/* Paired Visit Sessions (arrived -> left + duration) */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleCol}>
            <Text style={styles.cardTitle}>Recent visits</Text>
            <Text style={styles.cardMetaNote}>Arrival to departure stays</Text>
          </View>
          {hasMoreVisits ? (
            <TouchableOpacity activeOpacity={0.72} onPress={onOpenLog}>
              <Text style={styles.cardLink}>See log ›</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {recentVisits.length > 0 ? (
          <View>
            {recentVisits.map((visit, idx) => {
              const isLatestForUser =
                latestVisitByUser.get(visit.userId)?.arrivedAt === visit.arrivedAt;
              const isLiveHere =
                visit.leftAt == null &&
                isLatestForUser &&
                hereNowUserIds.has(visit.userId);
              const rangeLabel = visit.leftAt
                ? `${formatClock(visit.arrivedAt)} → ${formatClock(visit.leftAt)}`
                : isLiveHere
                  ? `${formatClock(visit.arrivedAt)} → Still here`
                  : `${formatClock(visit.arrivedAt)} · No exit recorded`;
              return (
                <View key={`${visit.userId}-${visit.arrivedAt}`}>
                  {idx > 0 ? <View style={styles.rowDivider} /> : null}
                  <TouchableOpacity
                    style={styles.visitRow}
                    activeOpacity={0.72}
                    onPress={() =>
                      onOpenMemberHistory(visit.userId, visit.arrivedAt)
                    }
                  >
                    <View
                      style={[
                        styles.avatar,
                        isLiveHere && styles.avatarLive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.avatarText,
                          isLiveHere && styles.avatarTextLive,
                        ]}
                      >
                        {initials(visit.actorName)}
                      </Text>
                    </View>
                    <View style={styles.visitBody}>
                      <Text style={styles.visitName} numberOfLines={1}>
                        {visit.actorName}
                      </Text>
                      <Text style={styles.visitMeta} numberOfLines={1}>
                        {shortDay(visit.arrivedAt)} · {rangeLabel}
                      </Text>
                    </View>
                    {visit.dwellMs != null ? (
                      <View style={styles.durationPill}>
                        <Text style={styles.durationPillText}>
                          {formatDurationMs(visit.dwellMs)}
                        </Text>
                      </View>
                    ) : isLiveHere ? (
                      <View style={styles.liveDurationPill}>
                        <Text style={styles.liveDurationText}>Here now</Text>
                      </View>
                    ) : (
                      <Text style={styles.openPillText}>Open</Text>
                    )}
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        ) : (
          <Text style={styles.emptyInline}>
            No arrivals recorded at this place in this period.
          </Text>
        )}
      </View>

      {dayChartSlot}

      {/* Secondary: When this place gets busiest */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleCol}>
            <Text style={styles.cardTitle}>
              {dayPartsScopeLabel
                ? `When it's busiest · ${dayPartsScopeLabel}`
                : "When it's busiest"}
            </Text>
            <Text style={styles.cardMetaNote}>
              Arrivals &amp; departures · {dayPartsTotal} total
            </Text>
          </View>
          {peakDayPart ? (
            <Text style={styles.peakPill}>Most in {peakDayPart.label}</Text>
          ) : null}
        </View>
        <View style={styles.dayPartsList}>
          {dayParts.map((bucket) => (
            <BusyPeriodRow
              key={bucket.id}
              bucket={bucket}
              maxCount={maxDayPart}
              isPeak={peakDayPart?.id === bucket.id}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

type PlaceVisitorsProps = {
  visitors: ServerVisitorStats[];
  memberFilter: string | null;
  onToggleMember: (userId: string) => void;
};

/** Place-specific Visitors ranking: visit count, total time spent, avg stay, last visit. */
export function PlaceVisitorsSection({
  visitors,
  memberFilter,
  onToggleMember,
}: PlaceVisitorsProps) {
  if (visitors.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyCardTitle}>No visitors in this period</Text>
        <Text style={styles.emptyCardSub}>
          Try switching to a longer time range above.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Top visitors</Text>
      <Text style={styles.cardHint}>
        Tap someone to filter this place&apos;s summary and log.
      </Text>
      {visitors.map((visitor, idx) => {
        const selected = memberFilter === visitor.userId;
        const avgMs =
          visitor.completedCount > 0
            ? Math.round(visitor.totalDwellMs / visitor.completedCount)
            : null;
        const meta = [
          `${visitor.visitCount} ${visitor.visitCount === 1 ? "visit" : "visits"}`,
          visitor.totalDwellMs > 0
            ? `${formatDurationMs(visitor.totalDwellMs)} total`
            : null,
          avgMs != null ? `avg ${formatDurationMs(avgMs)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <View key={visitor.userId}>
            {idx > 0 && !selected ? <View style={styles.rowDivider} /> : null}
            <TouchableOpacity
              style={[
                styles.visitorRow,
                selected && styles.visitorRowSelected,
              ]}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onToggleMember(visitor.userId)}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initials(visitor.actorName)}</Text>
              </View>
              <View style={styles.visitBody}>
                <View style={styles.nameLine}>
                  <Text style={styles.visitName} numberOfLines={1}>
                    {visitor.actorName}
                  </Text>
                  {visitor.sos > 0 ? (
                    <View style={styles.sosPill}>
                      <Text style={styles.sosPillText}>{visitor.sos} SOS</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.visitMeta} numberOfLines={1}>
                  {meta || "Activity recorded"}
                </Text>
              </View>
              <View style={styles.visitorRight}>
                <Text style={styles.visitorLast}>
                  {visitor.lastAt ? shortDay(visitor.lastAt) : "-"}
                </Text>
                {selected ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={16}
                    color={GLASS_PURPLE}
                  />
                ) : null}
              </View>
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 10,
  },
  heroCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  heroCardOccupied: {
    backgroundColor: "#F2FBF7",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.22)",
  },
  heroHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginBottom: 8,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: GLASS_GREEN,
  },
  heroTitleOccupied: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#065F46",
  },
  heroPeopleList: {
    gap: 2,
  },
  heroDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(16, 185, 129, 0.16)",
    marginLeft: 44,
  },
  heroPersonRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
    gap: 10,
  },
  heroAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(16, 185, 129, 0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  heroAvatarText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#047857",
  },
  heroPersonBody: {
    flex: 1,
    minWidth: 0,
  },
  heroPersonName: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  heroPersonSub: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  heroEmptyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  heroEmptyIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F6F4FA",
    alignItems: "center",
    justifyContent: "center",
  },
  heroEmptyTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  liveDurationPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.14)",
  },
  liveDurationText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#047857",
    fontVariant: ["tabular-nums"],
  },
  summaryCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  metricRow: {
    flexDirection: "row",
    gap: 8,
  },
  metricTile: {
    flex: 1,
    backgroundColor: "#F6F4FA",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
  },
  metricTileAlert: {
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  metricValue: {
    fontSize: 20,
    fontWeight: "800",
    color: GLASS_INK,
    fontVariant: ["tabular-nums"],
  },
  metricValueAlert: {
    color: GLASS_RED,
  },
  metricLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  metricDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotGreen: {
    backgroundColor: GLASS_GREEN,
  },
  dotPurple: {
    backgroundColor: GLASS_PURPLE,
  },
  dotRed: {
    backgroundColor: GLASS_RED,
  },
  metricLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  metricLabelAlert: {
    color: GLASS_RED,
  },
  summaryMeta: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    fontWeight: "500",
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 8,
  },
  cardTitleCol: {
    flexShrink: 1,
    gap: 1,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  cardMetaNote: {
    fontSize: 11,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
  },
  cardHint: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginBottom: 8,
    marginTop: 2,
  },
  cardLink: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  peakPill: {
    fontSize: 11,
    fontWeight: "700",
    color: GLASS_PURPLE,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(36, 0, 71, 0.07)",
    marginLeft: 44,
  },
  visitRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    gap: 10,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarLive: {
    backgroundColor: "rgba(16, 185, 129, 0.16)",
  },
  avatarText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  avatarTextLive: {
    color: "#047857",
  },
  visitBody: {
    flex: 1,
    minWidth: 0,
  },
  nameLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  visitName: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_INK,
  },
  visitMeta: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  durationPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#F5F2FC",
  },
  durationPillText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
    fontVariant: ["tabular-nums"],
  },
  openPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  emptyInline: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
    paddingVertical: 8,
  },
  dayPartsList: {
    gap: 8,
  },
  dayPartRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dayPartIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: "#F6F4FA",
    alignItems: "center",
    justifyContent: "center",
  },
  dayPartIconPeak: {
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  dayPartLabelCol: {
    width: 78,
  },
  dayPartLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: GLASS_INK,
  },
  dayPartLabelPeak: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  dayPartRange: {
    fontSize: 10,
    color: GLASS_INK_MUTED,
  },
  dayPartTrack: {
    flex: 1,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#F3F0F9",
    overflow: "hidden",
  },
  dayPartCountCol: {
    width: 68,
    alignItems: "flex-end",
  },
  dayPartCount: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    fontVariant: ["tabular-nums"],
  },
  dayPartCountPeak: {
    color: GLASS_PURPLE,
  },
  dayPartSplit: {
    fontSize: 9.5,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  visitorRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
    gap: 10,
  },
  visitorRowSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.09)",
  },
  visitorRight: {
    alignItems: "flex-end",
    gap: 2,
  },
  visitorLast: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  sosPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(239, 68, 68, 0.12)",
  },
  sosPillText: {
    fontSize: 10,
    fontWeight: "700",
    color: GLASS_RED,
  },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 20,
    alignItems: "center",
  },
  emptyCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptyCardSub: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 4,
  },
});
