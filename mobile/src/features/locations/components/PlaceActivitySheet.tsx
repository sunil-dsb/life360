import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import React from "react";

import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import { Collapsible, ContentSwap, Skeleton, SkeletonGroup } from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { SheetHeader } from "@/shared/components/SheetHeader";
import { getCircleActivity } from "@/features/locations/services/locations";
import type { CircleActivityItem } from "@/features/locations/types";
import {
  buildActivityInsights,
  formatDurationMs,
  isSosEventActive,
  type ActivityVisit,
} from "@/features/locations/activity/activityInsights";
import {
  fetchCircleInsightsSummary,
  type InsightsSummary,
} from "@/features/locations/activity/insightsSummary";

export interface ActivityHereNowMember {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  placeId?: string | null;
  placeName: string;
}

const MAX_DAY_OFFSET = 29;
const MAX_EVENTS = 100;
const PREVIEW_LIMIT = 5;
const PLACE_VISITS_PREVIEW_LIMIT = 4;
const LEFT_BLUE = "#2563EB";

type PlaceActivitySheetProps = {
  circleId: string | null;
  placeId?: string | null;
  placeName?: string | null;
  hasPlaces: boolean;
  reloadKey?: number;
  onClose: () => void;
  onFocusSos?: (item: CircleActivityItem) => void;
  placesList?: { id: string; name: string }[];
  membersHereNow?: ActivityHereNowMember[];
  memberCount?: number;
};

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayOffsetFromNow(iso: string): number {
  const eventDay = startOfLocalDay(new Date(iso));
  const today = startOfLocalDay(new Date());
  return Math.round((today.getTime() - eventDay.getTime()) / 86_400_000);
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatWhen(iso: string): string {
  const offset = dayOffsetFromNow(iso);
  const clock = formatClock(iso);
  if (offset === 0) return `Today · ${clock}`;
  if (offset === 1) return `Yesterday · ${clock}`;
  const date = new Date(iso).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
  return `${date} · ${clock}`;
}

function ActivityRowSkeleton() {
  return (
    <View style={styles.skeletonRow}>
      <Skeleton width={32} height={32} radius={16} />
      <View style={styles.skeletonRowBody}>
        <Skeleton width="72%" height={13} radius={5} />
        <Skeleton
          width="42%"
          height={10}
          radius={5}
          style={styles.skeletonRowGap}
        />
      </View>
    </View>
  );
}

function ActivityPreviewSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonWrap}>
      <Skeleton width="100%" height={106} radius={16} />
      <View style={styles.skeletonList}>
        <ActivityRowSkeleton />
        <ActivityRowSkeleton />
        <ActivityRowSkeleton />
      </View>
    </SkeletonGroup>
  );
}

export function PlaceActivitySheet({
  circleId,
  placeId = null,
  placeName = null,
  hasPlaces,
  reloadKey = 0,
  onClose,
  onFocusSos,
  placesList = [],
  membersHereNow = [],
}: PlaceActivitySheetProps) {
  const router = useRouter();
  const [events, setEvents] = React.useState<CircleActivityItem[]>([]);
  const [serverSummary, setServerSummary] = React.useState<InsightsSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<Error | null>(null);
  const [retryKey, setRetryKey] = React.useState(0);
  const [summaryNowMs, setSummaryNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      if (!circleId) {
        if (!cancelled) {
          setEvents([]);
          setServerSummary(null);
          setLoading(false);
        }
        return;
      }
      setLoading(true);
      const now = Date.now();
      try {
        const [rows, summaryRes] = await Promise.all([
          getCircleActivity({
            circleId,
            placeId,
            limit: MAX_EVENTS,
          }),
          fetchCircleInsightsSummary({
            circleId,
            placeId,
            preset: "7d",
            nowMs: now,
          }).catch(() => null),
        ]);
        if (!cancelled) {
          setSummaryNowMs(now);
          setEvents(rows);
          setServerSummary(summaryRes);
          setLoading(false);
        }
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        console.warn("Activity sheet failed:", err.message);
        if (!cancelled) {
          setError(err);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [circleId, placeId, reloadKey, retryKey]);

  const openHistory = (userId: string, dayOffset: number) => {
    onClose();
    router.push(`/member/${userId}?dayOffset=${dayOffset}`);
  };

  const isPlaceView = Boolean(placeId);
  const stateKey =
    error && events.length === 0
      ? "error"
      : loading && events.length === 0
        ? "loading"
        : events.length === 0
          ? "empty"
          : "ready";

  const hasServerSummary = serverSummary != null;
  const fallbackSummary = React.useMemo(
    () =>
      buildActivityInsights(events, {
        nowMs: summaryNowMs,
        preset: "7d",
        exhausted: events.length < MAX_EVENTS,
        placeId,
        places: placesList,
      }),
    [events, placeId, placesList, summaryNowMs],
  );
  const arrivalsCount = serverSummary
    ? serverSummary.kpis.arrivals
    : fallbackSummary.kpis.arrivals;
  const departuresCount = serverSummary
    ? serverSummary.kpis.departures
    : fallbackSummary.kpis.departures;
  const sosCount = serverSummary
    ? serverSummary.kpis.sos
    : fallbackSummary.kpis.sos;
  const activeSosCount = serverSummary
    ? serverSummary.kpis.activeSos
    : fallbackSummary.kpis.activeSos;
  const totalVisitsCount = serverSummary
    ? serverSummary.totalVisits
    : fallbackSummary.visits.length;
  const visitsList = serverSummary
    ? serverSummary.recentVisits
    : fallbackSummary.visits;
  const hitCapInWindow =
    !hasServerSummary &&
    !fallbackSummary.coverage.coversRangeStart &&
    events.length >= MAX_EVENTS;
  const windowLabel = hitCapInWindow ? "Recent (latest 100)" : "Last 7 days";
  const placeStats = isPlaceView
    ? serverSummary
      ? (serverSummary.perPlace[0] ?? null)
      : (fallbackSummary.perPlace[0] ?? null)
    : null;

  const activeSosEvents: CircleActivityItem[] = React.useMemo(() => {
    if (serverSummary) {
      return serverSummary.activeSos.map((item) => ({
        eventKey: item.eventKey,
        eventKind: "sos",
        sourceEventId: item.sourceEventId,
        userId: item.userId,
        actorName: item.actorName,
        actorAvatarUrl: null,
        placeId: item.placeId,
        placeName: item.placeName,
        occurredAt: item.occurredAt,
        resolvedAt: null,
        resolvedByName: null,
        lat: item.lat,
        lng: item.lng,
      }));
    }
    return events.filter(
      (event) =>
        event.eventKind === "sos" &&
        isSosEventActive(event.occurredAt, event.resolvedAt, summaryNowMs),
    );
  }, [events, serverSummary, summaryNowMs]);

  const hereNowMembers = React.useMemo(() => {
    if (!isPlaceView) return membersHereNow;
    return membersHereNow.filter(
      (member) =>
        member.placeId === placeId ||
        (!member.placeId && placeName != null && member.placeName === placeName),
    );
  }, [isPlaceView, membersHereNow, placeId, placeName]);

  const previewEvents = React.useMemo(
    () => events.slice(0, PREVIEW_LIMIT),
    [events],
  );
  const hasMoreEvents = events.length > PREVIEW_LIMIT;

  const hereNowUserIds = React.useMemo(
    () => new Set(hereNowMembers.map((m) => m.userId)),
    [hereNowMembers],
  );
  const latestVisitByUser = React.useMemo(() => {
    const map = new Map<string, ActivityVisit>();
    for (const v of visitsList) {
      if (!map.has(v.userId)) map.set(v.userId, v);
    }
    return map;
  }, [visitsList]);
  const previewVisits = React.useMemo(
    () => visitsList.slice(0, PLACE_VISITS_PREVIEW_LIMIT),
    [visitsList],
  );
  const hasMoreVisits =
    totalVisitsCount > PLACE_VISITS_PREVIEW_LIMIT || events.length > PREVIEW_LIMIT;

  const openActivityScreen = (initialTab: "overview" | "timeline") => {
    if (!circleId) return;
    const targetPlaceId = placeId;
    const targetPlaceName = placeName;
    onClose();
    router.push({
      pathname: "/activity-insights",
      params: {
        circleId,
        initialTab,
        ...(targetPlaceId
          ? {
              placeId: targetPlaceId,
              ...(targetPlaceName ? { placeName: targetPlaceName } : {}),
            }
          : {}),
      },
    });
  };

  const retry = () => {
    setError(null);
    setLoading(true);
    setRetryKey((k) => k + 1);
  };

  return (
    <View style={styles.container}>
      <SheetHeader
        leadingIcon={isPlaceView ? "location-outline" : "pulse-outline"}
        leadingColor={GLASS_PURPLE}
        title={isPlaceView ? (placeName ?? "Place activity") : "Activity"}
        onClose={onClose}
      />

      <ContentSwap stateKey={stateKey} animateHeight={false}>
        {stateKey === "error" && error ? (
          <View style={styles.errorNoticeWrap}>
            <ErrorNotice
              title="Couldn't load activity"
              message={error.message}
              onRetry={retry}
            />
          </View>
        ) : stateKey === "loading" ? (
          <ActivityPreviewSkeleton />
        ) : stateKey === "empty" ? (
          isPlaceView ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons name="pulse-outline" size={22} color={GLASS_PURPLE} />
              </View>
              <Text style={styles.emptyTitle}>
                No activity at {placeName ?? "this place"} yet
              </Text>
              <Text style={styles.emptySub}>
                Arrivals, departures, and SOS alerts show up here automatically.
              </Text>
            </View>
          ) : hasPlaces ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons name="pulse-outline" size={22} color={GLASS_PURPLE} />
              </View>
              <Text style={styles.emptyTitle}>No activity yet</Text>
              <Text style={styles.emptySub}>
                Arrivals, departures, and SOS alerts show up here as members move.
              </Text>
            </View>
          ) : (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons name="location-outline" size={22} color={GLASS_PURPLE} />
              </View>
              <Text style={styles.emptyTitle}>No saved places yet</Text>
              <Text style={styles.emptySub}>
                Add Home, School, or Work to see arrivals and alerts here.
              </Text>
              <TouchableOpacity
                style={styles.addPlaceButton}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Add a place"
                onPress={() => {
                  onClose();
                  router.push("/places");
                }}
              >
                <Text style={styles.addPlaceButtonText}>Add a place</Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <View style={styles.body}>
            <Collapsible open={!!error}>
              {error ? (
                <View style={styles.refreshErrorRow}>
                  <Text style={styles.refreshErrorText}>
                    Couldn&apos;t refresh activity.
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={retry}
                    hitSlop={8}
                  >
                    <Text style={styles.refreshRetryText}>Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </Collapsible>

            {activeSosEvents.map((event) => {
              const canFocus =
                event.lat != null && event.lng != null && !!onFocusSos;
              const banner = (
                <View style={styles.activeSosBanner}>
                  <Ionicons name="alert-circle" size={16} color={GLASS_RED} />
                  <Text style={styles.activeSosBannerText} numberOfLines={1}>
                    Active SOS · {event.actorName} ({formatWhen(event.occurredAt)})
                  </Text>
                  {canFocus ? (
                    <Text style={styles.activeSosAction}>Map ›</Text>
                  ) : null}
                </View>
              );
              return canFocus ? (
                <TouchableOpacity
                  key={event.eventKey}
                  activeOpacity={0.72}
                  accessibilityRole="button"
                  accessibilityLabel={`${event.actorName} SOS is active. View location`}
                  onPress={() => onFocusSos?.(event)}
                >
                  {banner}
                </TouchableOpacity>
              ) : (
                <View key={event.eventKey}>{banner}</View>
              );
            })}

            {isPlaceView ? (
              <>
                {/* Place-first Live Occupancy card */}
                <View
                  style={[
                    styles.occupancyCard,
                    hereNowMembers.length > 0 && styles.occupancyCardLive,
                  ]}
                >
                  {hereNowMembers.length > 0 ? (
                    <View style={styles.occupancyLiveRow}>
                      <View style={styles.occupancyLiveHead}>
                        <View style={styles.hereNowDot} />
                        <Text style={styles.occupancyLiveTitle}>
                          Here now · {hereNowMembers.length}
                        </Text>
                      </View>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.hereNowStrip}
                      >
                        {hereNowMembers.map((member) => (
                          <View key={member.userId} style={styles.hereNowChip}>
                            <Text style={styles.hereNowChipText} numberOfLines={1}>
                              {member.displayName}
                            </Text>
                          </View>
                        ))}
                      </ScrollView>
                    </View>
                  ) : (
                    <View style={styles.occupancyEmptyRow}>
                      <View style={styles.occupancyEmptyIcon}>
                        <Ionicons
                          name="location-outline"
                          size={16}
                          color={GLASS_INK_MUTED}
                        />
                      </View>
                      <View style={styles.rowBody}>
                        <Text style={styles.occupancyEmptyTitle}>
                          No one here right now
                        </Text>
                        {events[0] ? (
                          <Text style={styles.time} numberOfLines={1}>
                            Last: {events[0].actorName}{" "}
                            {events[0].eventKind === "arrived"
                              ? "arrived"
                              : events[0].eventKind === "left"
                                ? "left"
                                : "sent SOS"}{" "}
                            · {formatWhen(events[0].occurredAt)}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  )}
                </View>

                {/* Place-focused stats: Visits, Avg stay, SOS */}
                <View style={styles.summaryCard}>
                  <View style={styles.summaryHeader}>
                    <Text style={styles.summaryTitle}>{windowLabel}</Text>
                    <TouchableOpacity
                      style={styles.insightsLink}
                      activeOpacity={0.72}
                      accessibilityRole="button"
                      accessibilityLabel="Open place insights"
                      onPress={() => openActivityScreen("overview")}
                    >
                      <Ionicons name="bar-chart-outline" size={13} color={GLASS_PURPLE} />
                      <Text style={styles.insightsLinkText}>Place insights</Text>
                      <Ionicons name="chevron-forward" size={13} color={GLASS_PURPLE} />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.metricRow}>
                    <View style={styles.metricTile}>
                      <Text style={styles.metricValue}>{totalVisitsCount}</Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotArrived]} />
                        <Text style={styles.metricLabel} numberOfLines={1}>
                          Visits
                        </Text>
                      </View>
                    </View>

                    <View style={styles.metricTile}>
                      <Text style={styles.metricValue}>
                        {placeStats?.avgDwellMs != null
                          ? formatDurationMs(placeStats.avgDwellMs)
                          : "-"}
                      </Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotPurple]} />
                        <Text style={styles.metricLabel} numberOfLines={1}>
                          Avg stay
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.metricTile,
                        activeSosCount > 0 && styles.metricTileAlert,
                      ]}
                    >
                      <Text
                        style={[
                          styles.metricValue,
                          activeSosCount > 0 && styles.metricValueAlert,
                        ]}
                      >
                        {sosCount}
                      </Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotSos]} />
                        <Text
                          style={[
                            styles.metricLabel,
                            activeSosCount > 0 && styles.metricLabelAlert,
                          ]}
                          numberOfLines={1}
                        >
                          SOS
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Paired recent visits (arrived -> left + stay length) */}
                <Text style={styles.recentTitle}>Recent visits</Text>
                <View style={styles.recentCard}>
                  {previewVisits.length > 0 ? (
                    previewVisits.map((visit, idx) => {
                      const offset = dayOffsetFromNow(visit.arrivedAt);
                      const canOpenHistory = offset >= 0 && offset <= MAX_DAY_OFFSET;
                      const isLatest =
                        latestVisitByUser.get(visit.userId)?.arrivedAt ===
                        visit.arrivedAt;
                      const isLiveHere =
                        visit.leftAt == null &&
                        isLatest &&
                        hereNowUserIds.has(visit.userId);
                      const spanText = visit.leftAt
                        ? `${formatClock(visit.arrivedAt)} → ${formatClock(visit.leftAt)}`
                        : isLiveHere
                          ? `${formatClock(visit.arrivedAt)} → Still here`
                          : `${formatClock(visit.arrivedAt)} · No exit recorded`;
                      const whenText = `${formatWhen(visit.arrivedAt).split(" · ")[0]} · ${spanText}`;
                      const content = (
                        <View style={styles.rowInner}>
                          <View
                            style={[
                              styles.visitAvatar,
                              isLiveHere && styles.visitAvatarLive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.visitAvatarText,
                                isLiveHere && styles.visitAvatarTextLive,
                              ]}
                            >
                              {visit.actorName.trim().charAt(0).toUpperCase() || "?"}
                            </Text>
                          </View>
                          <View style={styles.rowBody}>
                            <Text style={styles.rowText} numberOfLines={1}>
                              {visit.actorName}
                            </Text>
                            <Text style={styles.time} numberOfLines={1}>
                              {whenText}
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
                        </View>
                      );

                      return (
                        <View key={`${visit.userId}-${visit.arrivedAt}`}>
                          {idx > 0 ? <View style={styles.rowDivider} /> : null}
                          {canOpenHistory ? (
                            <TouchableOpacity
                              style={styles.row}
                              activeOpacity={0.72}
                              accessibilityRole="button"
                              accessibilityLabel={`${visit.actorName}, ${whenText}. View history`}
                              onPress={() => openHistory(visit.userId, offset)}
                            >
                              {content}
                            </TouchableOpacity>
                          ) : (
                            <View style={styles.row}>{content}</View>
                          )}
                        </View>
                      );
                    })
                  ) : (
                    <Text style={styles.emptyVisitsInline}>
                      No arrivals recorded in this window yet.
                    </Text>
                  )}
                </View>

                {hasMoreVisits ? (
                  <TouchableOpacity
                    style={styles.seeMoreBtn}
                    activeOpacity={0.78}
                    accessibilityRole="button"
                    accessibilityLabel="See full place log"
                    onPress={() => openActivityScreen("timeline")}
                  >
                    <Text style={styles.seeMoreText}>See full place log</Text>
                    <Ionicons name="chevron-forward" size={16} color={GLASS_PURPLE} />
                  </TouchableOpacity>
                ) : null}
              </>
            ) : (
              <>
                {/* Clean 7-day circle summary card: balanced 3 tiles + subtle Insights link */}
                <View style={styles.summaryCard}>
                  <View style={styles.summaryHeader}>
                    <Text style={styles.summaryTitle}>{windowLabel}</Text>
                    <TouchableOpacity
                      style={styles.insightsLink}
                      activeOpacity={0.72}
                      accessibilityRole="button"
                      accessibilityLabel="View full insights"
                      onPress={() => openActivityScreen("overview")}
                    >
                      <Ionicons name="bar-chart-outline" size={13} color={GLASS_PURPLE} />
                      <Text style={styles.insightsLinkText}>View insights</Text>
                      <Ionicons name="chevron-forward" size={13} color={GLASS_PURPLE} />
                    </TouchableOpacity>
                  </View>

                  <View style={styles.metricRow}>
                    <View style={styles.metricTile}>
                      <Text style={styles.metricValue}>{arrivalsCount}</Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotArrived]} />
                        <Text style={styles.metricLabel} numberOfLines={1}>
                          Arrivals
                        </Text>
                      </View>
                    </View>

                    <View style={styles.metricTile}>
                      <Text style={styles.metricValue}>{departuresCount}</Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotLeft]} />
                        <Text style={styles.metricLabel} numberOfLines={1}>
                          Departures
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.metricTile,
                        activeSosCount > 0 && styles.metricTileAlert,
                      ]}
                    >
                      <Text
                        style={[
                          styles.metricValue,
                          activeSosCount > 0 && styles.metricValueAlert,
                        ]}
                      >
                        {sosCount}
                      </Text>
                      <View style={styles.metricLabelRow}>
                        <View style={[styles.metricDot, styles.dotSos]} />
                        <Text
                          style={[
                            styles.metricLabel,
                            activeSosCount > 0 && styles.metricLabelAlert,
                          ]}
                          numberOfLines={1}
                        >
                          SOS
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                {hereNowMembers.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.hereNowStrip}
                  >
                    {hereNowMembers.map((member) => (
                      <View key={member.userId} style={styles.hereNowChip}>
                        <View style={styles.hereNowDot} />
                        <Text style={styles.hereNowChipText} numberOfLines={1}>
                          {member.displayName} · {member.placeName}
                        </Text>
                      </View>
                    ))}
                  </ScrollView>
                ) : null}

                {/* Compact recent preview (latest 5 events only) */}
                <Text style={styles.recentTitle}>Recent</Text>

                <View style={styles.recentCard}>
                  {previewEvents.map((event, idx) => {
                    const offset = dayOffsetFromNow(event.occurredAt);
                    const isSos = event.eventKind === "sos";
                    const isSosActive =
                      isSos &&
                      isSosEventActive(
                        event.occurredAt,
                        event.resolvedAt,
                        summaryNowMs,
                      );
                    const canOpenHistory =
                      !isSos && offset >= 0 && offset <= MAX_DAY_OFFSET;
                    const canFocusSos =
                      isSos && event.lat != null && event.lng != null && !!onFocusSos;
                    const pressable = canOpenHistory || canFocusSos;
                    const placeLabel = event.placeName ?? placeName ?? "a place";

                    let title: string;
                    if (isSos) {
                      title = event.placeName
                        ? `${event.actorName} sent SOS at ${event.placeName}`
                        : `${event.actorName} sent SOS`;
                    } else if (event.eventKind === "arrived") {
                      title = `${event.actorName} arrived at ${placeLabel}`;
                    } else {
                      title = `${event.actorName} left ${placeLabel}`;
                    }

                    const whenText = formatWhen(event.occurredAt);
                    const subtitle = isSos
                      ? `${whenText} · ${
                          event.resolvedAt
                            ? "Resolved"
                            : isSosActive
                              ? "Active now"
                              : "Past SOS"
                        }`
                      : whenText;

                    const iconName = isSos
                      ? "alert-circle"
                      : event.eventKind === "arrived"
                        ? "log-in-outline"
                        : "log-out-outline";
                    const iconColor = isSos
                      ? GLASS_RED
                      : event.eventKind === "arrived"
                        ? GLASS_GREEN
                        : LEFT_BLUE;

                    const inner = (
                      <View style={styles.rowInner}>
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
                          <Ionicons name={iconName} size={15} color={iconColor} />
                        </View>
                        <View style={styles.rowBody}>
                          <Text style={styles.rowText} numberOfLines={1}>
                            {title}
                          </Text>
                          <Text
                            style={[
                              styles.time,
                              isSosActive && styles.activeSosText,
                            ]}
                          >
                            {subtitle}
                          </Text>
                        </View>
                        {pressable ? (
                          <Ionicons
                            name="chevron-forward"
                            size={15}
                            color={GLASS_INK_MUTED}
                          />
                        ) : null}
                      </View>
                    );

                    return (
                      <View key={event.eventKey}>
                        {idx > 0 ? <View style={styles.rowDivider} /> : null}
                        {pressable ? (
                          <TouchableOpacity
                            style={[styles.row, isSos && styles.sosRow]}
                            activeOpacity={0.72}
                            accessibilityRole="button"
                            accessibilityLabel={
                              isSos
                                ? `${title}, ${subtitle}. View location`
                                : `${title}, ${subtitle}. View location history`
                            }
                            onPress={() => {
                              if (isSos) {
                                onFocusSos?.(event);
                              } else {
                                openHistory(event.userId, offset);
                              }
                            }}
                          >
                            {inner}
                          </TouchableOpacity>
                        ) : (
                          <View style={[styles.row, isSos && styles.sosRow]}>
                            {inner}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>

                {hasMoreEvents ? (
                  <TouchableOpacity
                    style={styles.seeMoreBtn}
                    activeOpacity={0.78}
                    accessibilityRole="button"
                    accessibilityLabel="See more activity"
                    onPress={() => openActivityScreen("timeline")}
                  >
                    <Text style={styles.seeMoreText}>See more activity</Text>
                    <Ionicons name="chevron-forward" size={16} color={GLASS_PURPLE} />
                  </TouchableOpacity>
                ) : null}
              </>
            )}
          </View>
        )}
      </ContentSwap>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexShrink: 1,
  },
  body: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 12,
  },
  refreshErrorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  refreshErrorText: {
    flex: 1,
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  refreshRetryText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_RED,
  },
  activeSosBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
  },
  activeSosBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_RED,
  },
  activeSosAction: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_RED,
  },
  summaryCard: {
    backgroundColor: "#F5F3FA",
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  summaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  summaryTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    letterSpacing: 0.2,
  },
  insightsLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  insightsLinkText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  metricRow: {
    flexDirection: "row",
    gap: 8,
  },
  metricTile: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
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
  dotArrived: {
    backgroundColor: GLASS_GREEN,
  },
  dotLeft: {
    backgroundColor: LEFT_BLUE,
  },
  dotSos: {
    backgroundColor: GLASS_RED,
  },
  dotPurple: {
    backgroundColor: GLASS_PURPLE,
  },
  occupancyCard: {
    backgroundColor: "#F8F7FB",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  occupancyCardLive: {
    backgroundColor: "#F2FBF7",
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.22)",
  },
  occupancyLiveRow: {
    gap: 8,
  },
  occupancyLiveHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  occupancyLiveTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#065F46",
  },
  occupancyEmptyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  occupancyEmptyIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  occupancyEmptyTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  visitAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    marginRight: 10,
  },
  visitAvatarLive: {
    backgroundColor: "rgba(16, 185, 129, 0.16)",
  },
  visitAvatarText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  visitAvatarTextLive: {
    color: "#047857",
  },
  durationPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
  },
  durationPillText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
    fontVariant: ["tabular-nums"],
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
  },
  openPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  emptyVisitsInline: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  metricLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  metricLabelAlert: {
    color: GLASS_RED,
  },
  hereNowStrip: {
    gap: 6,
  },
  hereNowChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.10)",
  },
  hereNowDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: GLASS_GREEN,
  },
  hereNowChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
    maxWidth: 180,
  },
  recentTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    paddingHorizontal: 2,
    marginBottom: -4,
  },
  recentCard: {
    backgroundColor: "#F8F7FB",
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(36, 0, 71, 0.08)",
    marginLeft: 42,
  },
  row: {
    paddingVertical: 9,
    borderRadius: 10,
  },
  sosRow: {
    backgroundColor: "rgba(239, 68, 68, 0.06)",
    marginHorizontal: -10,
    paddingHorizontal: 10,
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
  },
  eventIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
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
  rowBody: {
    flex: 1,
  },
  rowText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_INK,
  },
  time: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  activeSosText: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  seeMoreBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.09)",
  },
  seeMoreText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  skeletonWrap: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 12,
  },
  skeletonList: {
    gap: 4,
  },
  skeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
  },
  skeletonRowBody: {
    flex: 1,
    marginLeft: 10,
  },
  skeletonRowGap: {
    marginTop: 5,
  },
  errorNoticeWrap: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingVertical: 28,
  },
  emptyIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
  },
  addPlaceButton: {
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: GLASS_PURPLE,
  },
  addPlaceButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
});
