import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getCircle } from "@/features/circles/services/circles";
import { getCirclePresence } from "@/features/locations/services/locations";
import type { CircleActivityItem, MemberPresence } from "@/features/locations/types";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import {
  Collapsible,
  ContentSwap,
  GlassIconButton,
  Skeleton,
  SkeletonGroup,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  buildActivityInsights,
  formatDurationMs,
  type ActivityKindFilter,
  type ActivityMemberLite,
  type ActivityPlaceLite,
  type ActivityRangePreset,
} from "./activityInsights";
import { useActivityEvents } from "./useActivityEvents";

const RANGE_OPTIONS: { value: ActivityRangePreset; label: string }[] = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

const KIND_OPTIONS: { value: ActivityKindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "arrived", label: "Arrivals" },
  { value: "left", label: "Departures" },
  { value: "sos", label: "SOS" },
];

const RECENT_LIST_CAP = 100;
const LEFT_BLUE = "#2563EB";
const WEEKDAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const PLACE_BAR_COLORS = ["#7C3AED", "#10B981", "#2563EB", "#F59E0B", "#EF4444", "#06B6D4"];

function formatDay(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

function formatDayTime(iso: string | null): string {
  if (!iso) return "-";
  const date = new Date(iso);
  return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} · ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function hourLabel(hour: number): string {
  const suffix = hour < 12 ? "am" : "pm";
  return `${hour % 12 || 12} ${suffix}`;
}

function dayOffsetFromNow(iso: string): number {
  const event = new Date(iso);
  const eventDay = new Date(event.getFullYear(), event.getMonth(), event.getDate()).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - eventDay) / 86_400_000);
}

function initials(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function DashboardSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonWrap}>
      <View style={styles.kpiGrid}>
        {[0, 1, 2, 3].map((index) => (
          <View key={index} style={styles.kpiCardSkeleton}>
            <Skeleton width={36} height={22} radius={6} />
            <Skeleton width="70%" height={11} radius={5} style={styles.skeletonGap} />
          </View>
        ))}
      </View>
      <Skeleton width="100%" height={150} radius={16} style={styles.skeletonGap} />
      <Skeleton width="100%" height={110} radius={16} style={styles.skeletonGap} />
      <Skeleton width="100%" height={110} radius={16} style={styles.skeletonGap} />
    </SkeletonGroup>
  );
}

export default function ActivityDashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    circleId?: string;
    placeId?: string;
    placeName?: string;
  }>();
  const circleId = params.circleId ?? null;
  const placeId = params.placeId ?? null;
  const placeNameParam = params.placeName ?? null;

  const setPendingMapFocus = useNotificationInboxStore((s) => s.setPendingMapFocus);

  const { events, loading, loadingOlder, exhausted, error, loadOlder, retry } =
    useActivityEvents(circleId, placeId);

  const [preset, setPreset] = React.useState<ActivityRangePreset>("7d");
  const [nowMs] = React.useState(() => Date.now());
  const [memberFilter, setMemberFilter] = React.useState<string | null>(null);
  const [kindFilter, setKindFilter] = React.useState<ActivityKindFilter>("all");
  const [members, setMembers] = React.useState<ActivityMemberLite[]>([]);
  const [places, setPlaces] = React.useState<ActivityPlaceLite[]>([]);
  const [presences, setPresences] = React.useState<MemberPresence[]>([]);

  // Circle members/places are denominators (zero-activity rows) and feed
  // here-now names. Failures are non-blocking: events alone still render.
  React.useEffect(() => {
    if (!circleId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const circle = await getCircle(circleId);
        if (cancelled) return;
        setMembers(
          circle.members.map((member) => ({
            userId: member.userId,
            displayName: member.displayName ?? "Member",
            avatarUrl: member.avatarUrl ?? null,
          })),
        );
        setPlaces(circle.places.map((place) => ({ id: place.id, name: place.name })));
      } catch (e) {
        console.warn("Dashboard circle load failed:", e instanceof Error ? e.message : e);
      }
      try {
        const rows = await getCirclePresence(circleId);
        if (!cancelled) setPresences(rows);
      } catch (e) {
        console.warn("Dashboard presence load failed:", e instanceof Error ? e.message : e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circleId]);

  const insights = React.useMemo(
    () =>
      buildActivityInsights(events, {
        nowMs,
        preset,
        exhausted,
        placeId,
        memberUserId: memberFilter,
        kindFilter,
        members,
        places,
      }),
    [events, nowMs, preset, exhausted, placeId, memberFilter, kindFilter, members, places],
  );

  const isPlaceView = Boolean(placeId);
  const memberNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) map.set(member.userId, member.displayName);
    return map;
  }, [members]);

  const activeSosList = React.useMemo(
    () =>
      events.filter((event) => {
        if (event.eventKind !== "sos" || event.resolvedAt) return false;
        if (placeId && event.placeId !== placeId) return false;
        const ms = Date.parse(event.occurredAt);
        return ms >= insights.rangeStartMs && ms <= insights.rangeEndMs;
      }),
    [events, placeId, insights.rangeStartMs, insights.rangeEndMs],
  );

  const hereNow = React.useMemo(
    () =>
      presences
        .filter(
          (presence) =>
            presence.status === "at_place" &&
            presence.place != null &&
            (!placeId || presence.place.id === placeId),
        )
        .sort((a, b) => b.durationMinutes - a.durationMinutes),
    [presences, placeId],
  );

  const placeTitle = placeNameParam ?? insights.perPlace[0]?.placeName ?? "Saved place";
  const title = isPlaceView ? `${placeTitle} insights` : "Circle insights";
  const subtitle = isPlaceView
    ? "Arrivals, departures and SOS at this place"
    : "Arrivals, departures and SOS across your circle";

  const stateKey =
    error && events.length === 0
      ? "error"
      : loading && events.length === 0
        ? "loading"
        : events.length === 0
          ? "empty"
          : "ready";

  const totalMembers = members.length;
  const maxDayTotal = Math.max(1, ...insights.perDay.map((day) => day.total));
  const maxPlaceArrivals = Math.max(1, ...insights.perPlace.map((place) => place.arrivals));
  const maxHourTotal = Math.max(
    1,
    ...insights.hourHistogram.map(
      (count, hour) => count + insights.hourDepartureHistogram[hour],
    ),
  );
  const maxWeekdayTotal = Math.max(1, ...insights.weekdayHistogram);
  const maxBucketCount = Math.max(
    1,
    ...insights.visitLengthBuckets.map((bucket) => bucket.count),
  );
  const sosChartMaxMs = Math.max(
    60_000,
    ...insights.sosSeries.map((point) => point.resolutionMs ?? 0),
  );
  const placesWithDwell = insights.perPlace
    .filter((place) => place.completedVisits > 0 && place.totalDwellMs > 0)
    .sort((a, b) => b.totalDwellMs - a.totalDwellMs);
  const totalDwellAll = placesWithDwell.reduce(
    (sum, place) => sum + place.totalDwellMs,
    0,
  );
  const presetLabel =
    preset === "24h" ? "24 hours" : preset === "7d" ? "7 days" : "30 days";
  const deltaText = (current: number, prior: number): string => {
    const diff = current - prior;
    if (diff > 0) return `up ${diff}`;
    if (diff < 0) return `down ${-diff}`;
    return "same";
  };
  const recentShown = insights.filtered.slice(0, RECENT_LIST_CAP);
  const partial = !insights.coverage.coversRangeStart && !exhausted && events.length > 0;

  // The range window is anchored when the screen opens; changing the preset
  // only moves the start, so no new "now" is needed here.
  const changePreset = (next: ActivityRangePreset) => {
    setPreset(next);
  };

  const openMemberHistory = React.useCallback(
    (userId: string, occurredAt: string) => {
      const offset = dayOffsetFromNow(occurredAt);
      if (offset < 0 || offset > 29) return;
      router.push(`/member/${userId}?dayOffset=${offset}`);
    },
    [router],
  );

  const focusSos = React.useCallback(
    (event: CircleActivityItem) => {
      if (event.lat == null || event.lng == null) return;
      setPendingMapFocus({
        circleId: circleId ?? undefined,
        userId: event.userId,
        lat: event.lat,
        lng: event.lng,
        eventId: event.sourceEventId,
        kind: "sos",
        createdAt: event.occurredAt,
        actorName: event.actorName,
      });
      router.dismissTo("/map");
    },
    [circleId, router, setPendingMapFocus],
  );

  const openPlace = React.useCallback(
    (targetPlaceId: string, targetPlaceName: string) => {
      if (!circleId) return;
      router.push({
        pathname: "/activity-insights",
        params: { circleId, placeId: targetPlaceId, placeName: targetPlaceName },
      });
    },
    [circleId, router],
  );

  const renderEventRow = (event: CircleActivityItem) => {
    const isSos = event.eventKind === "sos";
    const time = formatClock(event.occurredAt);
    let titleText: string;
    if (isSos) {
      titleText = event.placeName
        ? `${event.actorName} triggered SOS at ${event.placeName}`
        : `${event.actorName} triggered SOS`;
    } else if (event.eventKind === "arrived") {
      titleText = isPlaceView
        ? `${event.actorName} arrived`
        : `${event.actorName} arrived at ${event.placeName ?? "a place"}`;
    } else {
      titleText = isPlaceView
        ? `${event.actorName} left`
        : `${event.actorName} left ${event.placeName ?? "a place"}`;
    }
    const subtitleText = isSos
      ? `${time} · ${
          event.resolvedAt
            ? `Resolved${event.resolvedByName ? ` by ${event.resolvedByName}` : ""} at ${formatClock(event.resolvedAt)}`
            : "Active SOS"
        }`
      : `${formatDay(event.occurredAt)} · ${time}`;

    const iconName = isSos
      ? "alert-circle"
      : event.eventKind === "arrived"
        ? "log-in-outline"
        : "log-out-outline";
    const iconColor = isSos ? GLASS_RED : event.eventKind === "arrived" ? GLASS_GREEN : LEFT_BLUE;

    return (
      <TouchableOpacity
        key={event.eventKey}
        style={[styles.eventRow, isSos && styles.eventRowSos]}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={titleText}
        onPress={() =>
          isSos && event.lat != null && event.lng != null
            ? focusSos(event)
            : openMemberHistory(event.userId, event.occurredAt)
        }
      >
        <View
          style={[
            styles.eventIcon,
            isSos
              ? styles.eventIconSos
              : event.eventKind === "arrived"
                ? styles.eventIconArrived
                : styles.eventIconLeft,
          ]}
        >
          <Ionicons name={iconName} size={16} color={iconColor} />
        </View>
        <View style={styles.eventBody}>
          <Text style={styles.eventTitle} numberOfLines={2}>
            {titleText}
          </Text>
          <Text style={[styles.eventTime, isSos && !event.resolvedAt && styles.eventTimeActive]}>
            {subtitleText}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={GLASS_INK_MUTED} />
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <GlassIconButton
          icon="arrow-back"
          buttonSize={40}
          tint={GLASS_INK}
          accessibilityLabel="Go back"
          onPress={() => router.back()}
        />
        <View style={styles.headerText}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "error" && error ? (
          <View style={styles.stateWrap}>
            <ErrorNotice
              title="Couldn't load activity"
              message={error.message}
              onRetry={retry}
            />
          </View>
        ) : stateKey === "loading" ? (
          <ScrollView showsVerticalScrollIndicator={false}>
            <DashboardSkeleton />
          </ScrollView>
        ) : stateKey === "empty" ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="pulse-outline" size={24} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>
              {isPlaceView ? `No activity at ${placeTitle} yet` : "No circle activity yet"}
            </Text>
            <Text style={styles.emptySub}>
              Arrivals, departures and SOS alerts will appear here once members
              start moving between your saved places.
            </Text>
          </View>
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 28 },
            ]}
          >
            {/* Range presets */}
            <View style={styles.rangeRow}>
              {RANGE_OPTIONS.map((option) => {
                const selected = option.value === preset;
                return (
                  <TouchableOpacity
                    key={option.value}
                    style={[styles.rangeChip, selected && styles.rangeChipSelected]}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Show last ${option.label}`}
                    onPress={() => changePreset(option.value)}
                  >
                    <Text
                      style={[
                        styles.rangeChipText,
                        selected && styles.rangeChipTextSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Coverage + paging */}
            <View style={styles.card}>
              <Text style={styles.cardText}>
                {insights.coverage.loadedCount} events loaded ·{" "}
                {formatDay(insights.coverage.oldestLoadedAt)} to{" "}
                {formatDay(insights.coverage.newestLoadedAt)}
                {exhausted ? " · full history" : ""}
              </Text>
              <Collapsible open={partial}>
                <Text style={styles.warningText}>
                  Newest events first. Load older events to cover the full
                  selected range. Totals below only cover the loaded window.
                </Text>
              </Collapsible>
              <Collapsible open={!!error}>
                {error ? (
                  <View style={styles.inlineErrorRow}>
                    <Text style={styles.inlineErrorText} numberOfLines={2}>
                      Couldn’t load more. Showing what was already loaded.
                    </Text>
                    <TouchableOpacity onPress={loadOlder} hitSlop={8}>
                      <Text style={styles.retryText}>Retry</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </Collapsible>
              {!exhausted ? (
                <TouchableOpacity
                  style={styles.loadOlderButton}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Load older events"
                  disabled={loadingOlder}
                  onPress={loadOlder}
                >
                  {loadingOlder ? (
                    <ActivityIndicator size="small" color={GLASS_PURPLE} />
                  ) : (
                    <Ionicons name="time-outline" size={16} color={GLASS_PURPLE} />
                  )}
                  <Text style={styles.loadOlderText}>
                    {loadingOlder ? "Loading older…" : "Load older events"}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {activeSosList.length > 0 ? (
              <View style={styles.section}>
                {activeSosList.map((event) => (
                  <TouchableOpacity
                    key={event.eventKey}
                    style={styles.activeSosCard}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel={`${event.actorName} SOS is active. Show on map`}
                    onPress={() => focusSos(event)}
                  >
                    <Ionicons name="alert-circle" size={20} color={GLASS_RED} />
                    <View style={styles.activeSosBody}>
                      <Text style={styles.activeSosTitle}>
                        {event.actorName} triggered SOS
                      </Text>
                      <Text style={styles.activeSosSub}>
                        SOS since {formatDayTime(event.occurredAt)}
                        {event.placeName ? ` · at ${event.placeName}` : ""}
                      </Text>
                    </View>
                    <Text style={styles.activeSosAction}>Show on map</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {/* KPI cards */}
            <View style={styles.kpiGrid}>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiValue}>{insights.kpis.arrivals}</Text>
                <Text style={styles.kpiLabel}>Arrivals</Text>
                <Text style={styles.kpiSub}>
                  {insights.kpis.completedVisits} completed visits
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiValue}>{insights.kpis.departures}</Text>
                <Text style={styles.kpiLabel}>Departures</Text>
                <Text style={styles.kpiSub}>
                  {insights.kpis.openVisits} still inside
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text
                  style={[
                    styles.kpiValue,
                    insights.sos.active > 0 && styles.kpiValueAlert,
                  ]}
                >
                  {insights.sos.total}
                </Text>
                <Text style={styles.kpiLabel}>SOS alerts</Text>
                <Text style={styles.kpiSub}>
                  {insights.sos.active > 0
                    ? `${insights.sos.active} active now`
                    : insights.sos.avgResolutionMs != null
                      ? `avg resolved in ${formatDurationMs(insights.sos.avgResolutionMs)}`
                      : "none active"}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiValue}>
                  {insights.kpis.distinctMembers}
                  {totalMembers > 0 ? `/${totalMembers}` : ""}
                </Text>
                <Text style={styles.kpiLabel}>Active members</Text>
                <Text style={styles.kpiSub}>
                  across {insights.kpis.distinctPlaces} places
                </Text>
              </View>
            </View>

            {insights.previousPeriod.coversPrior ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  Compared with previous {presetLabel}
                </Text>
                <View style={styles.compareRow}>
                  <View style={styles.compareStat}>
                    <Text style={styles.compareValue}>{insights.kpis.arrivals}</Text>
                    <Text style={styles.compareLabel}>Arrivals</Text>
                    <Text style={styles.compareSub}>
                      {insights.previousPeriod.arrivals} before ·{" "}
                      {deltaText(insights.kpis.arrivals, insights.previousPeriod.arrivals)}
                    </Text>
                  </View>
                  <View style={styles.compareStat}>
                    <Text style={styles.compareValue}>{insights.kpis.departures}</Text>
                    <Text style={styles.compareLabel}>Departures</Text>
                    <Text style={styles.compareSub}>
                      {insights.previousPeriod.departures} before ·{" "}
                      {deltaText(
                        insights.kpis.departures,
                        insights.previousPeriod.departures,
                      )}
                    </Text>
                  </View>
                  <View style={styles.compareStat}>
                    <Text style={styles.compareValue}>{insights.kpis.sos}</Text>
                    <Text style={styles.compareLabel}>SOS</Text>
                    <Text style={styles.compareSub}>
                      {insights.previousPeriod.sos} before ·{" "}
                      {deltaText(insights.kpis.sos, insights.previousPeriod.sos)}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {hereNow.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  {isPlaceView ? "Here now" : "At a place now"}
                </Text>
                {hereNow.map((presence) => {
                  const name =
                    memberNameById.get(presence.userId) ?? "Someone";
                  return (
                    <TouchableOpacity
                      key={presence.userId}
                      style={styles.rankRow}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`${name} is at ${presence.place?.name ?? "a place"}`}
                      onPress={() => openMemberHistory(presence.userId, presence.since ?? new Date().toISOString())}
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{initials(name)}</Text>
                      </View>
                      <View style={styles.rankBody}>
                        <Text style={styles.rankTitle} numberOfLines={1}>
                          {name}
                        </Text>
                        <Text style={styles.rankSub} numberOfLines={1}>
                          at {presence.place?.name ?? "a place"} · since{" "}
                          {presence.since ? formatClock(presence.since) : "unknown"} ·{" "}
                          {formatDurationMs(presence.durationMinutes * 60_000)}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={GLASS_INK_MUTED} />
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {/* Trend */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Activity by day</Text>
              <View
                style={styles.chart}
                accessibilityLabel={`Activity by day. ${insights.perDay.map((day) => `${day.label}: ${day.total} events`).join(", ")}`}
              >
                {insights.perDay.map((day) => (
                  <View key={day.dayStartMs} style={styles.chartColumn}>
                    <View style={styles.chartBars}>
                      {day.sos > 0 ? (
                        <View
                          style={[
                            styles.chartSos,
                            { height: Math.max(8, (day.sos / maxDayTotal) * 72) },
                          ]}
                        />
                      ) : null}
                      {day.left > 0 ? (
                        <View
                          style={[
                            styles.chartLeft,
                            { height: (day.left / maxDayTotal) * 72 },
                          ]}
                        />
                      ) : null}
                      {day.arrived > 0 ? (
                        <View
                          style={[
                            styles.chartArrived,
                            { height: (day.arrived / maxDayTotal) * 72 },
                          ]}
                        />
                      ) : null}
                      {day.total === 0 ? <View style={styles.chartEmpty} /> : null}
                    </View>
                    <Text style={styles.chartLabel} numberOfLines={1}>
                      {new Date(day.dayStartMs).getDate()}
                    </Text>
                  </View>
                ))}
              </View>
              <View style={styles.legendRow}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.legendArrived]} />
                  <Text style={styles.legendText}>Arrivals</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.legendLeft]} />
                  <Text style={styles.legendText}>Departures</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.legendSos]} />
                  <Text style={styles.legendText}>SOS</Text>
                </View>
                {insights.peakHour ? (
                  <Text style={styles.peakText}>
                    Most arrivals around {hourLabel(insights.peakHour.hour)}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Activity by weekday</Text>
              <View
                style={styles.chart}
                accessibilityLabel={`Activity by weekday. ${insights.weekdayHistogram.map((count, index) => `${WEEKDAY_LABELS[index]}: ${count}`).join(", ")}`}
              >
                {insights.weekdayHistogram.map((count, index) => (
                  <View key={WEEKDAY_LABELS[index]} style={styles.chartColumn}>
                    <View style={styles.chartBars}>
                      {count > 0 ? (
                        <View
                          style={[
                            styles.chartPurple,
                            { height: (count / maxWeekdayTotal) * 72 },
                          ]}
                        />
                      ) : (
                        <View style={styles.chartEmpty} />
                      )}
                    </View>
                    <Text style={styles.chartLabel} numberOfLines={1}>
                      {WEEKDAY_LABELS[index]}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Activity by hour of day</Text>
              <View
                style={styles.chart}
                accessibilityLabel={`Activity by hour. Arrivals peak at ${insights.peakHour ? hourLabel(insights.peakHour.hour) : "no hour"}.`}
              >
                {insights.hourHistogram.map((arrived, hour) => {
                  const left = insights.hourDepartureHistogram[hour];
                  return (
                    <View key={hour} style={styles.chartColumn}>
                      <View style={styles.chartBars}>
                        {left > 0 ? (
                          <View
                            style={[
                              styles.chartLeft,
                              { height: (left / maxHourTotal) * 72 },
                            ]}
                          />
                        ) : null}
                        {arrived > 0 ? (
                          <View
                            style={[
                              styles.chartArrived,
                              { height: (arrived / maxHourTotal) * 72 },
                            ]}
                          />
                        ) : null}
                        {arrived + left === 0 ? <View style={styles.chartEmpty} /> : null}
                      </View>
                      <Text style={styles.chartLabel} numberOfLines={1}>
                        {hour % 6 === 0 ? hour : ""}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <View style={styles.legendRow}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.legendArrived]} />
                  <Text style={styles.legendText}>Arrivals</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, styles.legendLeft]} />
                  <Text style={styles.legendText}>Departures</Text>
                </View>
                <Text style={styles.legendText}>Hour shown every 6 hours</Text>
              </View>
            </View>

            {!isPlaceView && placesWithDwell.length > 0 && totalDwellAll > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Time at places</Text>
                <View style={styles.timeBar}>
                  {placesWithDwell.map((place, index) => (
                    <View
                      key={place.placeId}
                      style={{
                        width: `${(place.totalDwellMs / totalDwellAll) * 100}%`,
                        height: "100%",
                        backgroundColor:
                          PLACE_BAR_COLORS[index % PLACE_BAR_COLORS.length],
                      }}
                    />
                  ))}
                </View>
                <View style={styles.timeLegend}>
                  {placesWithDwell.map((place, index) => (
                    <View key={place.placeId} style={styles.legendItem}>
                      <View
                        style={[
                          styles.legendDot,
                          {
                            backgroundColor:
                              PLACE_BAR_COLORS[index % PLACE_BAR_COLORS.length],
                          },
                        ]}
                      />
                      <Text style={styles.legendText} numberOfLines={1}>
                        {place.placeName} · {formatDurationMs(place.totalDwellMs)}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Visit length</Text>
              <View style={styles.chart}>
                {insights.visitLengthBuckets.map((bucket) => (
                  <View key={bucket.id} style={styles.chartColumn}>
                    <Text style={styles.barValueText} numberOfLines={1}>
                      {bucket.count}
                    </Text>
                    <View style={styles.chartBars}>
                      {bucket.count > 0 ? (
                        <View
                          style={[
                            styles.chartPurple,
                            { height: (bucket.count / maxBucketCount) * 72 },
                          ]}
                        />
                      ) : (
                        <View style={styles.chartEmpty} />
                      )}
                    </View>
                    <Text style={styles.bucketLabel} numberOfLines={2}>
                      {bucket.label}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            {insights.sosSeries.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>SOS resolution time</Text>
                <View
                  style={styles.chart}
                  accessibilityLabel={`SOS resolution times. ${insights.sosSeries.map((point) => `${point.actorName}: ${point.active ? "still active" : formatDurationMs(point.resolutionMs)}`).join(", ")}`}
                >
                  {insights.sosSeries.map((point) => (
                    <View key={point.eventKey} style={styles.chartColumn}>
                      <Text
                        style={[
                          styles.barValueText,
                          point.active && styles.barValueAlert,
                        ]}
                        numberOfLines={1}
                      >
                        {point.active ? "active" : formatDurationMs(point.resolutionMs)}
                      </Text>
                      <View style={styles.chartBars}>
                        <View
                          style={[
                            styles.chartSos,
                            {
                              height: point.active
                                ? 72
                                : Math.max(
                                    8,
                                    ((point.resolutionMs ?? 0) / sosChartMaxMs) * 72,
                                  ),
                            },
                          ]}
                        />
                      </View>
                      <Text style={styles.chartLabel} numberOfLines={1}>
                        {point.actorName.split(" ")[0]}
                      </Text>
                    </View>
                  ))}
                </View>
                <Text style={styles.sectionHint}>
                  Time from SOS sent to resolved. Active SOS are shown at full height.
                </Text>
              </View>
            ) : null}

            {!isPlaceView && insights.perPlace.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Places</Text>
                {insights.perPlace
                  .filter((place) => place.arrivals + place.departures + place.sos > 0)
                  .map((place) => (
                    <TouchableOpacity
                      key={place.placeId}
                      style={styles.rankRow}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`${place.placeName}, ${place.arrivals} arrivals. View place insights`}
                      onPress={() => openPlace(place.placeId, place.placeName)}
                    >
                      <View style={styles.rankBody}>
                        <Text style={styles.rankTitle} numberOfLines={1}>
                          {place.placeName}
                          {place.sos > 0 ? (
                            <Text style={styles.sosBadge}> · {place.sos} SOS</Text>
                          ) : null}
                        </Text>
                        <Text style={styles.rankSub} numberOfLines={1}>
                          {place.completedVisits} visits · avg{" "}
                          {formatDurationMs(place.avgDwellMs)} · last{" "}
                          {formatDayTime(place.lastAt)}
                        </Text>
                        <View style={styles.shareTrack}>
                          <View
                            style={[
                              styles.shareFill,
                              {
                                width: `${Math.max(0, Math.min(100, (place.arrivals / maxPlaceArrivals) * 100))}%`,
                              },
                            ]}
                          />
                        </View>
                      </View>
                      <Text style={styles.rankCount}>{place.arrivals}</Text>
                      <Ionicons name="chevron-forward" size={16} color={GLASS_INK_MUTED} />
                    </TouchableOpacity>
                  ))}
              </View>
            ) : null}

            {isPlaceView && insights.perPlace.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>At this place</Text>
                {insights.perPlace.map((place) => (
                  <Text key={place.placeId} style={styles.cardText}>
                    {place.uniqueMembers} members visited · longest visit{" "}
                    {formatDurationMs(place.longestDwellMs)} · total time{" "}
                    {formatDurationMs(place.totalDwellMs)} · last visit{" "}
                    {formatDayTime(place.lastAt)}
                    {place.lastActorName ? ` by ${place.lastActorName}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}

            {insights.perMember.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Members</Text>
                <Text style={styles.sectionHint}>
                  Tap a member to filter everything below to them.
                </Text>
                {insights.perMember.map((member) => {
                  const selected = memberFilter === member.userId;
                  return (
                    <TouchableOpacity
                      key={member.userId}
                      style={[styles.rankRow, selected && styles.rankRowSelected]}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${member.actorName}, ${member.arrivals} arrivals. ${selected ? "Clear filter" : "Filter to this member"}`}
                      onPress={() =>
                        setMemberFilter(selected ? null : member.userId)
                      }
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{initials(member.actorName)}</Text>
                      </View>
                      <View style={styles.rankBody}>
                        <Text style={styles.rankTitle} numberOfLines={1}>
                          {member.actorName}
                          {member.sos > 0 ? (
                            <Text style={styles.sosBadge}> · {member.sos} SOS</Text>
                          ) : null}
                        </Text>
                        <Text style={styles.rankSub} numberOfLines={1}>
                          {member.arrivals} arrivals · {member.distinctPlaces}{" "}
                          places
                          {member.mostVisitedPlaceName
                            ? ` · most: ${member.mostVisitedPlaceName}`
                            : ""}
                        </Text>
                      </View>
                      <Text style={styles.rankLast}>{formatDay(member.lastAt)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {/* Kind filter for the list below */}
            <View style={styles.rangeRow}>
              {KIND_OPTIONS.map((option) => {
                const selected = option.value === kindFilter;
                return (
                  <TouchableOpacity
                    key={option.value}
                    style={[styles.rangeChip, selected && styles.rangeChipSelected]}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Filter list to ${option.label}`}
                    onPress={() => setKindFilter(option.value)}
                  >
                    <Text
                      style={[
                        styles.rangeChipText,
                        selected && styles.rangeChipTextSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              {memberFilter ? (
                <TouchableOpacity
                  style={[styles.rangeChip, styles.rangeChipSelected]}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="Clear member filter"
                  onPress={() => setMemberFilter(null)}
                >
                  <Text style={styles.rangeChipTextSelected}>
                    {memberNameById.get(memberFilter) ?? "Member"} ×
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {recentShown.length > 0 ? (
              <View>
                {recentShown.map(renderEventRow)}
                {insights.filtered.length > RECENT_LIST_CAP ? (
                  <Text style={styles.listNote}>
                    Showing the newest {RECENT_LIST_CAP} of{" "}
                    {insights.filtered.length} events in this view. Totals above
                    use all loaded events.
                  </Text>
                ) : null}
              </View>
            ) : (
              <View style={styles.emptyRange}>
                <Text style={styles.emptyRangeTitle}>
                  No activity in the last {preset === "24h" ? "24 hours" : preset === "7d" ? "7 days" : "30 days"}
                </Text>
                <Text style={styles.emptyRangeSub}>
                  {partial
                    ? "Load older events to check the full range."
                    : "Try a wider range, or check back after the next arrival."}
                </Text>
                {!exhausted ? (
                  <TouchableOpacity
                    style={styles.loadOlderButton}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    disabled={loadingOlder}
                    onPress={loadOlder}
                  >
                    {loadingOlder ? (
                      <ActivityIndicator size="small" color={GLASS_PURPLE} />
                    ) : (
                      <Ionicons name="time-outline" size={16} color={GLASS_PURPLE} />
                    )}
                    <Text style={styles.loadOlderText}>
                      {loadingOlder ? "Loading older…" : "Load older events"}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </ScrollView>
        )}
      </ContentSwap>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 10,
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: GLASS_INK,
  },
  headerSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  headerSpacer: {
    width: 40,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 4,
    gap: 12,
  },
  stateWrap: {
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  skeletonWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  skeletonGap: {
    marginTop: 10,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 14,
  },
  cardText: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: GLASS_INK,
    marginBottom: 8,
  },
  sectionHint: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    marginBottom: 6,
  },
  rangeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  rangeChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
  },
  rangeChipSelected: {
    backgroundColor: GLASS_PURPLE,
  },
  rangeChipText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
  },
  rangeChipTextSelected: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  warningText: {
    fontSize: 12,
    lineHeight: 16,
    color: "#B45309",
    marginTop: 8,
  },
  inlineErrorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  retryText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_RED,
  },
  loadOlderButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  loadOlderText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  activeSosCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    borderRadius: 18,
    padding: 14,
  },
  activeSosBody: {
    flex: 1,
  },
  activeSosTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: GLASS_RED,
  },
  activeSosSub: {
    fontSize: 12,
    color: GLASS_INK,
    marginTop: 2,
  },
  activeSosAction: {
    fontSize: 12,
    fontWeight: "800",
    color: GLASS_RED,
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  kpiCard: {
    width: "48%",
    flexGrow: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 14,
  },
  kpiCardSkeleton: {
    width: "48%",
    flexGrow: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 14,
  },
  kpiValue: {
    fontSize: 24,
    fontWeight: "800",
    color: GLASS_INK,
  },
  kpiValueAlert: {
    color: GLASS_RED,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 2,
  },
  kpiSub: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  rankRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  rankRowSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  rankBody: {
    flex: 1,
  },
  rankTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  rankSub: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  rankCount: {
    fontSize: 17,
    fontWeight: "800",
    color: GLASS_INK,
    marginHorizontal: 6,
  },
  rankLast: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  sosBadge: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.14)",
    marginRight: 10,
  },
  avatarText: {
    fontSize: 14,
    fontWeight: "800",
    color: GLASS_PURPLE,
  },
  shareTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    marginTop: 7,
    overflow: "hidden",
  },
  shareFill: {
    height: "100%",
    borderRadius: 3,
    backgroundColor: GLASS_PURPLE,
  },
  chart: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 104,
    gap: 3,
  },
  chartColumn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  chartBars: {
    height: 72,
    width: "100%",
    flexDirection: "column",
    justifyContent: "flex-end",
    alignItems: "stretch",
  },
  chartArrived: {
    backgroundColor: GLASS_GREEN,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  chartPurple: {
    backgroundColor: GLASS_PURPLE,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  barValueText: {
    fontSize: 10,
    fontWeight: "700",
    color: GLASS_INK,
    height: 14,
    textAlign: "center",
  },
  barValueAlert: {
    color: GLASS_RED,
  },
  bucketLabel: {
    fontSize: 10,
    color: GLASS_INK_MUTED,
    marginTop: 4,
    textAlign: "center",
    height: 26,
  },
  compareRow: {
    flexDirection: "row",
    gap: 10,
  },
  compareStat: {
    flex: 1,
  },
  compareValue: {
    fontSize: 19,
    fontWeight: "800",
    color: GLASS_INK,
  },
  compareLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 1,
  },
  compareSub: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    marginTop: 2,
    lineHeight: 15,
  },
  timeBar: {
    flexDirection: "row",
    height: 16,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "rgba(124, 58, 237, 0.08)",
  },
  timeLegend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 10,
  },
  chartLeft: {
    backgroundColor: LEFT_BLUE,
    marginBottom: 1,
  },
  chartSos: {
    backgroundColor: GLASS_RED,
    borderRadius: 3,
    marginBottom: 2,
  },
  chartEmpty: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(59, 58, 62, 0.12)",
  },
  chartLabel: {
    fontSize: 9,
    color: GLASS_INK_MUTED,
    marginTop: 4,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 10,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 3,
  },
  legendArrived: {
    backgroundColor: GLASS_GREEN,
  },
  legendLeft: {
    backgroundColor: LEFT_BLUE,
  },
  legendSos: {
    backgroundColor: GLASS_RED,
  },
  legendText: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    fontWeight: "600",
  },
  peakText: {
    fontSize: 11,
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  eventRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 4,
    backgroundColor: "#FFFFFF",
  },
  eventRowSos: {
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  eventIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  eventIconArrived: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  eventIconLeft: {
    backgroundColor: "rgba(37, 99, 235, 0.10)",
  },
  eventIconSos: {
    backgroundColor: "rgba(239, 68, 68, 0.14)",
  },
  eventBody: {
    flex: 1,
  },
  eventTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    lineHeight: 19,
  },
  eventTime: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  eventTimeActive: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  listNote: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 8,
    paddingHorizontal: 20,
  },
  emptyRange: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    alignItems: "center",
  },
  emptyRangeTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptyRangeSub: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 17,
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingTop: 64,
  },
  emptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 6,
    lineHeight: 19,
  },
});
