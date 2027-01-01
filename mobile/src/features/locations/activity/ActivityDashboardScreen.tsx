import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React from "react";
import {
  ActivityIndicator,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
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
  isSosEventActive,
  type ActivityKindFilter,
  type ActivityMemberLite,
  type ActivityPlaceLite,
  type ActivityRangePreset,
  type PlaceActivityStats,
} from "./activityInsights";
import { AnimatedBar } from "./AnimatedBar";
import type {
  ServerDayPartCounts,
  ServerLastEvent,
  ServerVisitorStats,
} from "./insightsSummary";
import { PlaceSummarySection, PlaceVisitorsSection } from "./PlaceInsightsBody";
import { PlacesPieChart } from "./PlacesPieChart";
import { useActivityEvents } from "./useActivityEvents";
import { useInsightsSummary } from "./useInsightsSummary";

type InsightsTab = "overview" | "people" | "log";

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

const LOG_PAGE_SIZE = 50;
const INFINITE_SCROLL_THRESHOLD_PX = 260;
const LEFT_BLUE = "#2563EB";

type DayPartId = "morning" | "afternoon" | "evening" | "night";

interface DayPartBucket {
  id: DayPartId;
  label: string;
  range: string;
  icon: keyof typeof Ionicons.glyphMap;
  arrived: number;
  left: number;
  count: number;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatDay(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function dayOffsetFromNow(iso: string): number {
  const eventDay = startOfLocalDay(new Date(iso)).getTime();
  const today = startOfLocalDay(new Date()).getTime();
  return Math.round((today - eventDay) / 86_400_000);
}

function relativeDayLabel(iso: string | null): string {
  if (!iso) return "-";
  const offset = dayOffsetFromNow(iso);
  if (offset === 0) return "Today";
  if (offset === 1) return "Yesterday";
  return formatDay(iso);
}

function timelineGroupLabel(iso: string): string {
  const offset = dayOffsetFromNow(iso);
  if (offset === 0) return "Today";
  if (offset === 1) return "Yesterday";
  return new Date(iso).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function dayBarLabel(dayStartMs: number): { top: string; bottom: string } {
  const d = new Date(dayStartMs);
  const todayMs = startOfLocalDay(new Date()).getTime();
  const diffDays = Math.round((todayMs - startOfLocalDay(d).getTime()) / 86_400_000);
  if (diffDays === 0) return { top: "Today", bottom: String(d.getDate()) };
  return {
    top: d.toLocaleDateString([], { weekday: "short" }),
    bottom: String(d.getDate()),
  };
}

function fullDayLabel(dayStartMs: number): string {
  const d = new Date(dayStartMs);
  const todayMs = startOfLocalDay(new Date()).getTime();
  const diffDays = Math.round((todayMs - startOfLocalDay(d).getTime()) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

function buildDayParts(arrivalsByHour: number[], departuresByHour: number[]): DayPartBucket[] {
  let morningIn = 0;
  let morningOut = 0;
  let afternoonIn = 0;
  let afternoonOut = 0;
  let eveningIn = 0;
  let eveningOut = 0;
  let nightIn = 0;
  let nightOut = 0;
  for (let h = 0; h < 24; h += 1) {
    const a = arrivalsByHour[h] ?? 0;
    const l = departuresByHour[h] ?? 0;
    if (h >= 5 && h < 12) {
      morningIn += a;
      morningOut += l;
    } else if (h >= 12 && h < 17) {
      afternoonIn += a;
      afternoonOut += l;
    } else if (h >= 17 && h < 21) {
      eveningIn += a;
      eveningOut += l;
    } else {
      nightIn += a;
      nightOut += l;
    }
  }
  return [
    {
      id: "morning",
      label: "Morning",
      range: "5 am – 12 pm",
      icon: "sunny-outline",
      arrived: morningIn,
      left: morningOut,
      count: morningIn + morningOut,
    },
    {
      id: "afternoon",
      label: "Afternoon",
      range: "12 – 5 pm",
      icon: "partly-sunny-outline",
      arrived: afternoonIn,
      left: afternoonOut,
      count: afternoonIn + afternoonOut,
    },
    {
      id: "evening",
      label: "Evening",
      range: "5 – 9 pm",
      icon: "cloudy-night-outline",
      arrived: eveningIn,
      left: eveningOut,
      count: eveningIn + eveningOut,
    },
    {
      id: "night",
      label: "Night",
      range: "9 pm – 5 am",
      icon: "moon-outline",
      arrived: nightIn,
      left: nightOut,
      count: nightIn + nightOut,
    },
  ];
}

function buildDayPartsFromCounts(counts: ServerDayPartCounts): DayPartBucket[] {
  return [
    {
      id: "morning",
      label: "Morning",
      range: "5 am – 12 pm",
      icon: "sunny-outline",
      arrived: counts.morningIn,
      left: counts.morningOut,
      count: counts.morningIn + counts.morningOut,
    },
    {
      id: "afternoon",
      label: "Afternoon",
      range: "12 – 5 pm",
      icon: "partly-sunny-outline",
      arrived: counts.afternoonIn,
      left: counts.afternoonOut,
      count: counts.afternoonIn + counts.afternoonOut,
    },
    {
      id: "evening",
      label: "Evening",
      range: "5 – 9 pm",
      icon: "cloudy-night-outline",
      arrived: counts.eveningIn,
      left: counts.eveningOut,
      count: counts.eveningIn + counts.eveningOut,
    },
    {
      id: "night",
      label: "Night",
      range: "9 pm – 5 am",
      icon: "moon-outline",
      arrived: counts.nightIn,
      left: counts.nightOut,
      count: counts.nightIn + counts.nightOut,
    },
  ];
}

function buildDayPartsForDay(
  filteredEvents: CircleActivityItem[],
  dayStartMs: number,
): DayPartBucket[] {
  const arrivedByHour = new Array<number>(24).fill(0);
  const leftByHour = new Array<number>(24).fill(0);
  for (const event of filteredEvents) {
    if (event.eventKind === "sos") continue;
    const d = new Date(event.occurredAt);
    if (startOfLocalDay(d).getTime() !== dayStartMs) continue;
    const h = d.getHours();
    if (event.eventKind === "arrived") arrivedByHour[h] += 1;
    else leftByHour[h] += 1;
  }
  return buildDayParts(arrivedByHour, leftByHour);
}

function initials(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function DashboardSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonWrap}>
      <Skeleton width="100%" height={56} radius={16} />
      <Skeleton width="100%" height={112} radius={16} style={styles.skeletonGap} />
      <Skeleton width="100%" height={156} radius={16} style={styles.skeletonGap} />
      <Skeleton width="100%" height={148} radius={16} style={styles.skeletonGap} />
    </SkeletonGroup>
  );
}

/** Simple single-color bar row for a place inside the Places & People tab. */
function PlaceBarRow({
  place,
  maxTotal,
  onOpen,
}: {
  place: PlaceActivityStats;
  maxTotal: number;
  onOpen: (placeId: string, placeName: string) => void;
}) {
  const [trackWidth, setTrackWidth] = React.useState(0);
  const total = place.arrivals + place.departures + place.sos;
  const metaParts = [
    `${place.arrivals} arrivals`,
    `${place.departures} left`,
    place.totalDwellMs > 0
      ? `${formatDurationMs(place.totalDwellMs)} total`
      : place.avgDwellMs != null
        ? `avg ${formatDurationMs(place.avgDwellMs)}`
        : null,
  ].filter(Boolean);

  return (
    <TouchableOpacity
      style={styles.placeRow}
      activeOpacity={0.72}
      accessibilityRole="button"
      accessibilityLabel={`${place.placeName}, ${place.arrivals} arrivals, ${place.departures} departures${place.sos > 0 ? `, ${place.sos} SOS` : ""}. Open place insights`}
      onPress={() => onOpen(place.placeId, place.placeName)}
    >
      <View style={styles.placeRowBody}>
        <View style={styles.placeTitleLine}>
          <Text style={styles.placeRowTitle} numberOfLines={1}>
            {place.placeName}
          </Text>
          {place.sos > 0 ? (
            <View style={styles.sosPill}>
              <Text style={styles.sosPillText}>{place.sos} SOS</Text>
            </View>
          ) : null}
        </View>
        <View
          style={styles.placeTrack}
          onLayout={(event) => {
            const width = Math.round(event.nativeEvent.layout.width);
            if (width !== trackWidth) setTrackWidth(width);
          }}
        >
          {trackWidth > 0 && total > 0 ? (
            <AnimatedBar
              orientation="horizontal"
              fraction={total / maxTotal}
              basisPx={trackWidth}
              minPx={6}
              style={{
                height: "100%",
                borderRadius: 5,
                backgroundColor: GLASS_PURPLE,
              }}
            />
          ) : null}
        </View>
        <Text style={styles.placeRowMeta} numberOfLines={1}>
          {metaParts.join(" · ")}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={GLASS_INK_MUTED} />
    </TouchableOpacity>
  );
}

export default function ActivityDashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    circleId?: string;
    placeId?: string;
    placeName?: string;
    initialTab?: string;
  }>();
  const circleId = params.circleId ?? null;
  const placeId = params.placeId ?? null;
  const placeNameParam = params.placeName ?? null;
  const isPlaceView = Boolean(placeId);
  const resolvedInitialTab: InsightsTab =
    params.initialTab === "people" || params.initialTab === "places"
      ? "people"
      : params.initialTab === "timeline" || params.initialTab === "log"
        ? "log"
        : "overview";

  const setPendingMapFocus = useNotificationInboxStore((s) => s.setPendingMapFocus);

  const { events, loading, loadingOlder, exhausted, error, loadOlder, retry } =
    useActivityEvents(circleId, placeId, LOG_PAGE_SIZE);

  const [preset, setPreset] = React.useState<ActivityRangePreset>("7d");
  const [activeTab, setActiveTab] = React.useState<InsightsTab>(resolvedInitialTab);
  const [nowMs] = React.useState(() => Date.now());
  const [memberFilter, setMemberFilter] = React.useState<string | null>(null);
  const [kindFilter, setKindFilter] = React.useState<ActivityKindFilter>("all");
  const [selectedDayStartMs, setSelectedDayStartMs] = React.useState<number | null>(null);
  const [members, setMembers] = React.useState<ActivityMemberLite[]>([]);
  const [places, setPlaces] = React.useState<ActivityPlaceLite[]>([]);
  const [presences, setPresences] = React.useState<MemberPresence[]>([]);
  const dayChartScrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);

  const summaryHook = useInsightsSummary({
    circleId,
    placeId,
    preset,
    memberUserId: memberFilter,
  });
  const serverSummary = summaryHook.summary;
  const hasServerSummary = serverSummary != null;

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

  const overviewInsights = React.useMemo(
    () =>
      buildActivityInsights(events, {
        nowMs,
        preset,
        exhausted,
        placeId,
        memberUserId: memberFilter,
        kindFilter: "all",
        members,
        places,
      }),
    [events, nowMs, preset, exhausted, placeId, memberFilter, members, places],
  );

  const logInsights = React.useMemo(
    () =>
      kindFilter === "all"
        ? overviewInsights
        : buildActivityInsights(events, {
            nowMs,
            preset,
            exhausted,
            placeId,
            memberUserId: memberFilter,
            kindFilter,
            members,
            places,
          }),
    [
      kindFilter,
      overviewInsights,
      events,
      nowMs,
      preset,
      exhausted,
      placeId,
      memberFilter,
      members,
      places,
    ],
  );

  const memberNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) map.set(member.userId, member.displayName);
    return map;
  }, [members]);

  const activeSosList: CircleActivityItem[] = React.useMemo(() => {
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
    return events.filter((event) => {
      if (event.eventKind !== "sos") return false;
      if (!isSosEventActive(event.occurredAt, event.resolvedAt, nowMs)) return false;
      if (placeId && event.placeId !== placeId) return false;
      if (memberFilter && event.userId !== memberFilter) return false;
      return true;
    });
  }, [events, memberFilter, nowMs, placeId, serverSummary]);

  const hereNow = React.useMemo(
    () =>
      presences
        .filter(
          (presence) =>
            presence.status === "at_place" &&
            presence.place != null &&
            (!placeId || presence.place.id === placeId) &&
            (!memberFilter || presence.userId === memberFilter),
        )
        .sort((a, b) => b.durationMinutes - a.durationMinutes),
    [presences, placeId, memberFilter],
  );

  const timelineGroups = React.useMemo(() => {
    const out: { key: string; label: string; events: CircleActivityItem[] }[] = [];
    for (const event of logInsights.filtered) {
      const key = String(startOfLocalDay(new Date(event.occurredAt)).getTime());
      let group = out[out.length - 1];
      if (!group || group.key !== key) {
        group = { key, label: timelineGroupLabel(event.occurredAt), events: [] };
        out.push(group);
      }
      group.events.push(event);
    }
    return out;
  }, [logInsights.filtered]);

  const arrivalsCount = serverSummary
    ? serverSummary.kpis.arrivals
    : overviewInsights.kpis.arrivals;
  const departuresCount = serverSummary
    ? serverSummary.kpis.departures
    : overviewInsights.kpis.departures;
  const sosTotalCount = serverSummary
    ? serverSummary.kpis.sos
    : overviewInsights.sos.total;
  const sosActiveCount = serverSummary
    ? serverSummary.kpis.activeSos
    : overviewInsights.sos.active;
  const distinctMembersCount = serverSummary
    ? serverSummary.kpis.distinctMembers
    : overviewInsights.kpis.distinctMembers;
  const distinctPlacesCount = serverSummary
    ? serverSummary.kpis.distinctPlaces
    : overviewInsights.kpis.distinctPlaces;
  const avgSosResolutionMs = serverSummary
    ? serverSummary.kpis.avgSosResolutionMs
    : overviewInsights.sos.avgResolutionMs;
  const perDay = serverSummary ? serverSummary.perDay : overviewInsights.perDay;
  const perPlaceList = serverSummary
    ? serverSummary.perPlace
    : overviewInsights.perPlace;
  const perMemberList = serverSummary
    ? serverSummary.perMember
    : overviewInsights.perMember;
  const recentVisitsList = serverSummary
    ? serverSummary.recentVisits
    : overviewInsights.visits;
  const totalVisitsCount = serverSummary
    ? serverSummary.totalVisits
    : overviewInsights.visits.length;

  const fallbackVisitors = React.useMemo<ServerVisitorStats[]>(() => {
    if (serverSummary) return [];
    const map = new Map<string, ServerVisitorStats>();
    for (const m of overviewInsights.perMember) {
      map.set(m.userId, {
        userId: m.userId,
        actorName: m.actorName,
        avatarUrl: m.avatarUrl,
        visitCount: 0,
        completedCount: 0,
        totalDwellMs: 0,
        sos: m.sos,
        lastAt: m.lastAt,
      });
    }
    for (const v of overviewInsights.visits) {
      let row = map.get(v.userId);
      if (!row) {
        row = {
          userId: v.userId,
          actorName: v.actorName,
          avatarUrl: null,
          visitCount: 0,
          completedCount: 0,
          totalDwellMs: 0,
          sos: 0,
          lastAt: v.arrivedAt,
        };
        map.set(v.userId, row);
      }
      row.visitCount += 1;
      if (v.dwellMs != null) {
        row.completedCount += 1;
        row.totalDwellMs += v.dwellMs;
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.totalDwellMs - a.totalDwellMs ||
        b.visitCount - a.visitCount ||
        a.actorName.localeCompare(b.actorName),
    );
  }, [overviewInsights.perMember, overviewInsights.visits, serverSummary]);
  const placeVisitors = serverSummary ? serverSummary.visitors : fallbackVisitors;

  const lastEventForPlace: ServerLastEvent | null = React.useMemo(() => {
    if (serverSummary?.lastEvent) return serverSummary.lastEvent;
    const ev = overviewInsights.filtered[0] ?? events[0] ?? null;
    if (!ev) return null;
    return {
      actorName: ev.actorName,
      eventKind: ev.eventKind,
      placeName: ev.placeName,
      occurredAt: ev.occurredAt,
    };
  }, [events, overviewInsights.filtered, serverSummary]);

  const maxDayTotal = Math.max(1, ...perDay.map((day) => day.total));
  const selectedDay = React.useMemo(() => {
    if (selectedDayStartMs == null) return null;
    return perDay.find((d) => d.dayStartMs === selectedDayStartMs) ?? null;
  }, [perDay, selectedDayStartMs]);

  const selectedDayPartsCounts: ServerDayPartCounts | null =
    selectedDay && "dayParts" in selectedDay && selectedDay.dayParts
      ? selectedDay.dayParts
      : null;

  const dayPartsScopeLabel: string | null =
    selectedDay && (selectedDayPartsCounts != null || !serverSummary)
      ? fullDayLabel(selectedDay.dayStartMs)
      : null;

  const dayParts = React.useMemo(() => {
    if (selectedDay && selectedDayPartsCounts) {
      return buildDayPartsFromCounts(selectedDayPartsCounts);
    }
    if (selectedDay && !serverSummary) {
      return buildDayPartsForDay(overviewInsights.filtered, selectedDay.dayStartMs);
    }
    return buildDayParts(
      serverSummary ? serverSummary.hourArrivals : overviewInsights.hourHistogram,
      serverSummary
        ? serverSummary.hourDepartures
        : overviewInsights.hourDepartureHistogram,
    );
  }, [
    overviewInsights.filtered,
    overviewInsights.hourDepartureHistogram,
    overviewInsights.hourHistogram,
    selectedDay,
    selectedDayPartsCounts,
    serverSummary,
  ]);
  const dayPartsTotal = dayParts.reduce((sum, b) => sum + b.count, 0);
  const maxDayPart = Math.max(1, ...dayParts.map((b) => b.count));
  const peakDayPart = React.useMemo(() => {
    const best = dayParts.reduce<DayPartBucket | null>(
      (acc, cur) => (cur.count > 0 && (!acc || cur.count > acc.count) ? cur : acc),
      null,
    );
    return best;
  }, [dayParts]);

  const placeTitle = placeNameParam ?? perPlaceList[0]?.placeName ?? "Saved place";
  const title = isPlaceView ? placeTitle : "Circle insights";
  const presetText =
    preset === "24h" ? "Last 24h" : preset === "7d" ? "Last 7 days" : "Last 30 days";
  const activeMemberName = memberFilter ? memberNameById.get(memberFilter) ?? "Member" : null;
  const subtitle = isPlaceView
    ? `${presetText} · ${activeMemberName ?? "Place summary"}`
    : `${presetText} · ${activeMemberName ?? "All members"}`;

  const tabs: { id: InsightsTab; label: string }[] = isPlaceView
    ? [
        { id: "overview", label: "Summary" },
        { id: "people", label: "Visitors" },
        { id: "log", label: "Log" },
      ]
    : [
        { id: "overview", label: "Overview" },
        { id: "people", label: "Places & People" },
        { id: "log", label: "Log" },
      ];

  const bothFailed =
    !!error &&
    events.length === 0 &&
    !hasServerSummary &&
    (!!summaryHook.error || summaryHook.unavailable);
  const initialLoading =
    !hasServerSummary &&
    ((summaryHook.loading && !summaryHook.unavailable) ||
      (loading && events.length === 0));
  const stateKey = bothFailed
    ? "error"
    : initialLoading
      ? "loading"
      : !hasServerSummary && events.length === 0
        ? "empty"
        : hasServerSummary &&
            serverSummary.totalEvents === 0 &&
            serverSummary.activeSos.length === 0 &&
            events.length === 0
          ? "empty"
          : "ready";

  const oldestLoadedMs =
    events.length > 0 ? Date.parse(events[events.length - 1].occurredAt) : Infinity;
  const effectiveRangeStartMs = serverSummary
    ? serverSummary.rangeStartMs
    : overviewInsights.rangeStartMs;
  const canLoadMoreInRange =
    !exhausted &&
    Number.isFinite(oldestLoadedMs) &&
    oldestLoadedMs >= effectiveRangeStartMs;
  const totalMembers =
    members.length > 0 ? members.length : (serverSummary?.totalMembers ?? 0);

  const placesActive = perPlaceList
    .filter((place) => place.arrivals + place.departures + place.sos > 0)
    .sort(
      (a, b) =>
        b.arrivals + b.departures + b.sos - (a.arrivals + a.departures + a.sos),
    );
  const quietPlaceCount = perPlaceList.length - placesActive.length;
  const maxPlaceTotal = Math.max(
    1,
    ...placesActive.map((place) => place.arrivals + place.departures + place.sos),
  );
  const topPlace = placesActive[0] ?? null;
  const currentPlaceStats = isPlaceView ? perPlaceList[0] ?? null : null;

  // Build one short plain-English takeaway sentence so users immediately get the picture.
  const totalSummaryEvents = arrivalsCount + departuresCount + sosTotalCount;
  let takeawayText: string;
  if (totalSummaryEvents === 0) {
    takeawayText = `No activity recorded in ${presetText.toLowerCase()}.`;
  } else if (sosActiveCount > 0) {
    takeawayText = `${sosActiveCount} active SOS alert${sosActiveCount === 1 ? "" : "s"} right now.`;
  } else {
    const parts: string[] = [];
    if (isPlaceView) {
      if (peakDayPart) {
        parts.push(`Busiest in the ${peakDayPart.label.toLowerCase()} (${peakDayPart.range})`);
      }
      if (currentPlaceStats?.avgDwellMs != null) {
        parts.push(`average stay is ${formatDurationMs(currentPlaceStats.avgDwellMs)}`);
      }
    } else {
      if (topPlace) {
        parts.push(`Most activity at ${topPlace.placeName}`);
      }
      if (peakDayPart) {
        parts.push(`busiest in the ${peakDayPart.label.toLowerCase()}`);
      }
    }
    takeawayText =
      parts.length === 0
        ? `${arrivalsCount} arrivals and ${departuresCount} departures in ${presetText.toLowerCase()}.`
        : `${parts.join(", ")}.`;
  }

  const metaSummaryLine = isPlaceView
    ? [
        currentPlaceStats?.avgDwellMs != null
          ? `Avg stay ${formatDurationMs(currentPlaceStats.avgDwellMs)}`
          : null,
        currentPlaceStats?.longestDwellMs != null
          ? `Longest ${formatDurationMs(currentPlaceStats.longestDwellMs)}`
          : null,
        distinctMembersCount > 0
          ? `${distinctMembersCount} ${distinctMembersCount === 1 ? "member" : "members"}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : [
        `${distinctMembersCount}${totalMembers > 0 ? ` of ${totalMembers}` : ""} members active`,
        `${distinctPlacesCount} ${distinctPlacesCount === 1 ? "place" : "places"}`,
        avgSosResolutionMs != null
          ? `Avg SOS ${formatDurationMs(avgSosResolutionMs)}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");

  const handleRetryAll = React.useCallback(() => {
    summaryHook.retry();
    retry();
  }, [retry, summaryHook]);

  const handleScroll = React.useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (activeTab !== "log" || !canLoadMoreInRange || loadingOlder || error) return;
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      if (distanceFromBottom < INFINITE_SCROLL_THRESHOLD_PX) {
        loadOlder();
      }
    },
    [activeTab, canLoadMoreInRange, error, loadOlder, loadingOlder],
  );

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
    const isSosActive =
      isSos && isSosEventActive(event.occurredAt, event.resolvedAt, nowMs);
    const time = formatClock(event.occurredAt);
    let titleText: string;
    if (isSos) {
      titleText = event.placeName
        ? `${event.actorName} sent SOS at ${event.placeName}`
        : `${event.actorName} sent SOS`;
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
            : isSosActive
              ? "Active now"
              : "Past SOS"
        }`
      : time;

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
        activeOpacity={0.72}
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
          <Ionicons name={iconName} size={15} color={iconColor} />
        </View>
        <View style={styles.eventBody}>
          <Text style={styles.eventTitle} numberOfLines={2}>
            {titleText}
          </Text>
          <Text style={[styles.eventTime, isSosActive && styles.eventTimeActive]}>
            {subtitleText}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={15} color={GLASS_INK_MUTED} />
      </TouchableOpacity>
    );
  };

  const renderDayBars = (scrollable: boolean) => (
    <View style={[styles.dayChartRow, scrollable && styles.dayChartRowScroll]}>
      {perDay.map((day) => {
        const isSelected = selectedDay?.dayStartMs === day.dayStartMs;
        const isDimmed = selectedDay != null && !isSelected;
        const labels = dayBarLabel(day.dayStartMs);
        const segmentCount =
          (day.arrived > 0 ? 1 : 0) +
          (day.left > 0 ? 1 : 0) +
          (day.sos > 0 ? 1 : 0);
        const minBarPx = segmentCount >= 3 ? 12 : segmentCount === 2 ? 10 : 8;
        return (
          <TouchableOpacity
            key={day.dayStartMs}
            style={[
              styles.dayCol,
              scrollable && styles.dayColScroll,
              isSelected && styles.dayColSelected,
              isDimmed && styles.dayColDimmed,
            ]}
            activeOpacity={0.72}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={`${fullDayLabel(day.dayStartMs)}: ${day.total} events. ${day.arrived} arrivals, ${day.left} departures, ${day.sos} SOS`}
            onPress={() =>
              setSelectedDayStartMs((prev) =>
                prev === day.dayStartMs ? null : day.dayStartMs,
              )
            }
          >
            <Text
              style={[
                styles.dayBarCount,
                isSelected && styles.dayBarCountSelected,
                day.total === 0 && styles.dayBarCountZero,
              ]}
            >
              {day.total > 0 ? day.total : ""}
            </Text>
            <View style={styles.dayBarTrack}>
              {day.total > 0 ? (
                <AnimatedBar
                  fraction={day.total / maxDayTotal}
                  basisPx={70}
                  minPx={minBarPx}
                  style={styles.dayBarFill}
                >
                  {day.sos > 0 ? (
                    <View
                      style={[
                        styles.dayBarSeg,
                        styles.dayBarSegSos,
                        { flex: day.sos },
                      ]}
                    />
                  ) : null}
                  {day.left > 0 ? (
                    <View
                      style={[
                        styles.dayBarSeg,
                        styles.dayBarSegLeft,
                        { flex: day.left },
                      ]}
                    />
                  ) : null}
                  {day.arrived > 0 ? (
                    <View
                      style={[
                        styles.dayBarSeg,
                        styles.dayBarSegArrived,
                        { flex: day.arrived },
                      ]}
                    />
                  ) : null}
                </AnimatedBar>
              ) : (
                <View style={styles.dayBarEmpty} />
              )}
            </View>
            <Text
              style={[styles.dayLabelTop, isSelected && styles.dayLabelSelected]}
              numberOfLines={1}
            >
              {labels.top}
            </Text>
            <Text
              style={[styles.dayLabelBottom, isSelected && styles.dayLabelSelected]}
              numberOfLines={1}
            >
              {labels.bottom}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const dayChartCard = (
    <View style={styles.card}>
      <View style={styles.cardHeaderRowCompact}>
        <Text style={styles.cardTitle}>Activity by day</Text>
        <Text style={styles.cardSubHint}>
          {selectedDay ? "Tap again to clear" : "Tap a day"}
        </Text>
      </View>
      <View style={[styles.dayLegendRow, styles.dayLegendSpacing]}>
        <View style={styles.dayLegendItem}>
          <View style={[styles.metricDot, styles.dotArrived]} />
          <Text style={styles.dayLegendText}>Arrivals</Text>
        </View>
        <View style={styles.dayLegendItem}>
          <View style={[styles.metricDot, styles.dotLeft]} />
          <Text style={styles.dayLegendText}>Departures</Text>
        </View>
        <View style={styles.dayLegendItem}>
          <View style={[styles.metricDot, styles.dotSos]} />
          <Text style={styles.dayLegendText}>SOS</Text>
        </View>
      </View>

      {preset === "30d" ? (
        <ScrollView
          ref={dayChartScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onContentSizeChange={() =>
            dayChartScrollRef.current?.scrollToEnd({ animated: false })
          }
        >
          {renderDayBars(true)}
        </ScrollView>
      ) : (
        renderDayBars(false)
      )}

      {selectedDay ? (
        <View style={styles.dayDetailStrip}>
          <Text style={styles.dayDetailTitle}>
            {fullDayLabel(selectedDay.dayStartMs)} · {selectedDay.total} total
          </Text>
          <View style={styles.dayLegendRow}>
            <View style={styles.dayLegendItem}>
              <View style={[styles.metricDot, styles.dotArrived]} />
              <Text style={styles.dayDetailCountText}>
                {selectedDay.arrived} in
              </Text>
            </View>
            <View style={styles.dayLegendItem}>
              <View style={[styles.metricDot, styles.dotLeft]} />
              <Text style={styles.dayDetailCountText}>
                {selectedDay.left} out
              </Text>
            </View>
            <View style={styles.dayLegendItem}>
              <View style={[styles.metricDot, styles.dotSos]} />
              <Text style={styles.dayDetailCountText}>
                {selectedDay.sos} SOS
              </Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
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
        {memberFilter ? (
          <TouchableOpacity
            style={styles.clearFilterPill}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Clear member filter"
            onPress={() => setMemberFilter(null)}
          >
            <Text style={styles.clearFilterText} numberOfLines={1}>
              {activeMemberName} ×
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "error" && (error || summaryHook.error) ? (
          <View style={styles.stateWrap}>
            <ErrorNotice
              title="Couldn't load insights"
              message={(summaryHook.error ?? error)?.message ?? "Please try again."}
              onRetry={handleRetryAll}
            />
          </View>
        ) : stateKey === "loading" ? (
          <ScrollView showsVerticalScrollIndicator={false}>
            <DashboardSkeleton />
          </ScrollView>
        ) : stateKey === "empty" ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons name="bar-chart-outline" size={24} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>
              {isPlaceView ? `No activity at ${placeTitle} yet` : "No activity yet"}
            </Text>
            <Text style={styles.emptySub}>
              Arrivals, departures, and SOS alerts show up here as members visit your saved places.
            </Text>
          </View>
        ) : (
          <View style={styles.readyWrap}>
            {/* Clean 2-row top controls: time picker + 3 tabs */}
            <View style={styles.controlsBlock}>
              <View style={styles.topFilterRow}>
                <View style={styles.rangeSegmented}>
                  {RANGE_OPTIONS.map((option) => {
                    const selected = option.value === preset;
                    return (
                      <TouchableOpacity
                        key={option.value}
                        style={[
                          styles.rangeSegBtn,
                          selected && styles.rangeSegBtnSelected,
                        ]}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setPreset(option.value);
                          setSelectedDayStartMs(null);
                        }}
                      >
                        <Text
                          style={[
                            styles.rangeSegText,
                            selected && styles.rangeSegTextSelected,
                          ]}
                        >
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.tabBar}>
                {tabs.map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <TouchableOpacity
                      key={tab.id}
                      style={styles.tabBtn}
                      activeOpacity={0.78}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      onPress={() => setActiveTab(tab.id)}
                    >
                      <Text
                        style={[
                          styles.tabText,
                          selected && styles.tabTextSelected,
                        ]}
                        numberOfLines={1}
                      >
                        {tab.label}
                      </Text>
                      <View
                        style={[
                          styles.tabIndicator,
                          selected && styles.tabIndicatorActive,
                        ]}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              onScroll={handleScroll}
              scrollEventThrottle={200}
              contentContainerStyle={[
                styles.content,
                { paddingBottom: insets.bottom + 24 },
              ]}
            >
              {activeSosList.map((event) => (
                <TouchableOpacity
                  key={event.eventKey}
                  style={styles.activeSosCard}
                  activeOpacity={0.78}
                  accessibilityRole="button"
                  accessibilityLabel={`${event.actorName} SOS is active. Show on map`}
                  onPress={() => focusSos(event)}
                >
                  <Ionicons name="alert-circle" size={18} color={GLASS_RED} />
                  <View style={styles.activeSosBody}>
                    <Text style={styles.activeSosTitle} numberOfLines={1}>
                      Active SOS · {event.actorName}
                    </Text>
                    <Text style={styles.activeSosSub} numberOfLines={1}>
                      Since{" "}
                      {dayOffsetFromNow(event.occurredAt) === 0
                        ? formatClock(event.occurredAt)
                        : `${relativeDayLabel(event.occurredAt)} · ${formatClock(event.occurredAt)}`}
                      {event.placeName ? ` at ${event.placeName}` : ""}
                    </Text>
                  </View>
                  <Text style={styles.activeSosAction}>Map ›</Text>
                </TouchableOpacity>
              ))}

              <ContentSwap stateKey={`tab-${activeTab}-${preset}-${memberFilter ?? "all"}`}>
                {activeTab === "overview" && isPlaceView ? (
                  <View style={styles.tabStack}>
                    <PlaceSummarySection
                      totalVisits={totalVisitsCount}
                      avgDwellMs={currentPlaceStats?.avgDwellMs ?? null}
                      longestDwellMs={currentPlaceStats?.longestDwellMs ?? null}
                      distinctMembers={distinctMembersCount}
                      sosTotal={sosTotalCount}
                      sosActive={sosActiveCount}
                      avgSosResolutionMs={avgSosResolutionMs}
                      recentVisits={recentVisitsList}
                      lastEvent={lastEventForPlace}
                      hereNow={hereNow}
                      memberNameById={memberNameById}
                      dayParts={dayParts}
                      dayPartsTotal={dayPartsTotal}
                      peakDayPart={peakDayPart}
                      maxDayPart={maxDayPart}
                      dayPartsScopeLabel={dayPartsScopeLabel}
                      dayChartSlot={dayChartCard}
                      onOpenMemberHistory={openMemberHistory}
                      onOpenLog={() => setActiveTab("log")}
                    />
                  </View>
                ) : activeTab === "overview" ? (
                  <View style={styles.tabStack}>
                    {/* 1-sentence plain-English takeaway */}
                    <View style={styles.takeawayCard}>
                      <View style={styles.takeawayIcon}>
                        <Ionicons name="sparkles-outline" size={16} color={GLASS_PURPLE} />
                      </View>
                      <Text style={styles.takeawayText}>{takeawayText}</Text>
                    </View>

                    {/* Balanced 3-number circle summary card */}
                    <View style={styles.summaryCard}>
                      <View style={styles.metricRow}>
                        <View style={styles.metricTile}>
                          <Text style={styles.metricValue}>
                            {arrivalsCount}
                          </Text>
                          <View style={styles.metricLabelRow}>
                            <View style={[styles.metricDot, styles.dotArrived]} />
                            <Text style={styles.metricLabel}>Arrivals</Text>
                          </View>
                        </View>

                        <View style={styles.metricTile}>
                          <Text style={styles.metricValue}>
                            {departuresCount}
                          </Text>
                          <View style={styles.metricLabelRow}>
                            <View style={[styles.metricDot, styles.dotLeft]} />
                            <Text style={styles.metricLabel}>Departures</Text>
                          </View>
                        </View>

                        <View
                          style={[
                            styles.metricTile,
                            sosActiveCount > 0 && styles.metricTileAlert,
                          ]}
                        >
                          <Text
                            style={[
                              styles.metricValue,
                              sosActiveCount > 0 && styles.metricValueAlert,
                            ]}
                          >
                            {sosTotalCount}
                          </Text>
                          <View style={styles.metricLabelRow}>
                            <View style={[styles.metricDot, styles.dotSos]} />
                            <Text
                              style={[
                                styles.metricLabel,
                                sosActiveCount > 0 && styles.metricLabelAlert,
                              ]}
                            >
                              SOS
                            </Text>
                          </View>
                        </View>
                      </View>
                      {metaSummaryLine ? (
                        <Text style={styles.summaryMeta}>{metaSummaryLine}</Text>
                      ) : null}
                    </View>

                    {/* Live circle snapshot promoted right below the 3 stats */}
                    {hereNow.length > 0 ? (
                      <View style={styles.card}>
                        <Text style={styles.cardTitle}>
                          At a place now · {hereNow.length}
                        </Text>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.hereNowStrip}
                        >
                          {hereNow.map((presence) => {
                            const name = memberNameById.get(presence.userId) ?? "Member";
                            return (
                              <TouchableOpacity
                                key={presence.userId}
                                style={styles.hereNowChip}
                                activeOpacity={0.75}
                                onPress={() =>
                                  openMemberHistory(
                                    presence.userId,
                                    presence.since ?? new Date().toISOString(),
                                  )
                                }
                              >
                                <View style={styles.hereNowDot} />
                                <Text style={styles.hereNowName} numberOfLines={1}>
                                  {name} · {presence.place?.name ?? "Place"}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>
                      </View>
                    ) : null}

                    {/* Interactive pie/donut chart of all active circle places */}
                    <PlacesPieChart
                      places={placesActive}
                      onOpenPlace={openPlace}
                      onSeeAll={() => setActiveTab("people")}
                    />

                    {/* Single clean bar chart with counts above bars + tap breakdown */}
                    {dayChartCard}
                  </View>
                ) : activeTab === "people" && isPlaceView ? (
                  <View style={styles.tabStack}>
                    <PlaceVisitorsSection
                      visitors={placeVisitors}
                      memberFilter={memberFilter}
                      onToggleMember={(uid) =>
                        setMemberFilter((prev) => (prev === uid ? null : uid))
                      }
                    />
                  </View>
                ) : activeTab === "people" ? (
                  <View style={styles.tabStack}>
                    {/* Places ranking (Circle view only) */}
                    {!isPlaceView ? (
                      placesActive.length > 0 ? (
                        <View style={styles.card}>
                          <Text style={styles.cardTitle}>Places</Text>
                          <Text style={styles.cardHint}>
                            Tap a place to see its summary.
                          </Text>
                          {placesActive.map((place) => (
                            <PlaceBarRow
                              key={place.placeId}
                              place={place}
                              maxTotal={maxPlaceTotal}
                              onOpen={openPlace}
                            />
                          ))}
                          {quietPlaceCount > 0 ? (
                            <Text style={styles.quietFoot}>
                              {quietPlaceCount} other saved{" "}
                              {quietPlaceCount === 1 ? "place had" : "places had"} no activity.
                            </Text>
                          ) : null}
                        </View>
                      ) : (
                        <View style={styles.emptyCard}>
                          <Text style={styles.emptyCardTitle}>
                            No place activity in {presetText.toLowerCase()}
                          </Text>
                          <Text style={styles.emptyCardSub}>
                            Try switching to a longer time range above.
                          </Text>
                        </View>
                      )
                    ) : null}

                    {/* People list (tap to filter all tabs) */}
                    {perMemberList.length > 0 ? (
                      <View style={styles.card}>
                        <Text style={styles.cardTitle}>People</Text>
                        <Text style={styles.cardHint}>
                          Tap someone to filter all tabs to them.
                        </Text>
                        {perMemberList.map((member) => {
                          const selected = memberFilter === member.userId;
                          const metaParts = [
                            `${member.arrivals} arrivals`,
                            `${member.departures} left`,
                            !isPlaceView && member.mostVisitedPlaceName
                              ? `top: ${member.mostVisitedPlaceName}`
                              : null,
                          ].filter(Boolean);
                          return (
                            <TouchableOpacity
                              key={member.userId}
                              style={[
                                styles.memberRow,
                                selected && styles.memberRowSelected,
                              ]}
                              activeOpacity={0.72}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              onPress={() =>
                                setMemberFilter(selected ? null : member.userId)
                              }
                            >
                              <View style={styles.avatar}>
                                <Text style={styles.avatarText}>
                                  {initials(member.actorName)}
                                </Text>
                              </View>
                              <View style={styles.memberRowBody}>
                                <View style={styles.placeTitleLine}>
                                  <Text style={styles.memberRowName} numberOfLines={1}>
                                    {member.actorName}
                                  </Text>
                                  {member.sos > 0 ? (
                                    <View style={styles.sosPill}>
                                      <Text style={styles.sosPillText}>
                                        {member.sos} SOS
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>
                                <Text style={styles.placeRowMeta} numberOfLines={1}>
                                  {metaParts.join(" · ")}
                                </Text>
                              </View>
                              <View style={styles.memberRight}>
                                <Text style={styles.memberLast}>
                                  {relativeDayLabel(member.lastAt)}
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
                          );
                        })}
                      </View>
                    ) : (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyCardTitle}>No member activity</Text>
                        <Text style={styles.emptyCardSub}>
                          Try a wider time range above.
                        </Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <View style={styles.tabStack}>
                    <View style={styles.kindChipRow}>
                      {KIND_OPTIONS.map((option) => {
                        const selected = option.value === kindFilter;
                        return (
                          <TouchableOpacity
                            key={option.value}
                            style={[
                              styles.kindChip,
                              selected && styles.kindChipSelected,
                            ]}
                            activeOpacity={0.75}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            onPress={() => setKindFilter(option.value)}
                          >
                            <Text
                              style={[
                                styles.kindChipText,
                                selected && styles.kindChipTextSelected,
                              ]}
                            >
                              {option.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {timelineGroups.length > 0 ? (
                      <View style={styles.timelineWrap}>
                        {timelineGroups.map((group) => (
                          <View key={group.key} style={styles.timelineGroup}>
                            <Text style={styles.timelineGroupLabel}>
                              {group.label}
                            </Text>
                            <View style={styles.timelineCard}>
                              {group.events.map((event, idx) => (
                                <View key={event.eventKey}>
                                  {idx > 0 ? <View style={styles.rowDivider} /> : null}
                                  {renderEventRow(event)}
                                </View>
                              ))}
                            </View>
                          </View>
                        ))}
                      </View>
                    ) : loading && events.length === 0 ? (
                      <View style={styles.logFooterWrap}>
                        <ActivityIndicator size="small" color={GLASS_PURPLE} />
                      </View>
                    ) : error && events.length === 0 ? (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyCardTitle}>
                          Couldn&apos;t load log
                        </Text>
                        <Text style={styles.emptyCardSub}>{error.message}</Text>
                        <TouchableOpacity
                          style={styles.logRetryBtn}
                          activeOpacity={0.75}
                          onPress={retry}
                        >
                          <Text style={styles.logRetryText}>Retry</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyCardTitle}>
                          No matching events
                        </Text>
                        <Text style={styles.emptyCardSub}>
                          Try another filter or wider time range.
                        </Text>
                        {canLoadMoreInRange ? (
                          <TouchableOpacity
                            style={styles.logRetryBtn}
                            activeOpacity={0.75}
                            disabled={loadingOlder}
                            onPress={loadOlder}
                          >
                            <Text style={styles.logRetryText}>
                              {loadingOlder ? "Searching…" : "Check older events"}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )}

                    {loadingOlder ? (
                      <View style={styles.logFooterWrap}>
                        <ActivityIndicator size="small" color={GLASS_PURPLE} />
                      </View>
                    ) : error && events.length > 0 ? (
                      <View style={styles.logFooterWrap}>
                        <Text style={styles.footerErrorText}>
                          Couldn&apos;t load more events.
                        </Text>
                        <TouchableOpacity
                          activeOpacity={0.75}
                          onPress={loadOlder}
                        >
                          <Text style={styles.logRetryText}>Tap to retry</Text>
                        </TouchableOpacity>
                      </View>
                    ) : timelineGroups.length > 0 && !canLoadMoreInRange ? (
                      <Text style={styles.listNote}>
                        End of {presetText.toLowerCase()}
                      </Text>
                    ) : null}
                  </View>
                )}
              </ContentSwap>
            </ScrollView>
          </View>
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
    paddingBottom: 14,
    gap: 12,
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.2,
  },
  headerSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  clearFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    maxWidth: 120,
  },
  clearFilterText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  readyWrap: {
    flex: 1,
  },
  controlsBlock: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 10,
  },
  topFilterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  rangeSegmented: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    borderRadius: 12,
    padding: 3,
    gap: 2,
  },
  rangeSegBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 9,
  },
  rangeSegBtnSelected: {
    backgroundColor: "#FFFFFF",
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 1,
  },
  rangeSegText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  rangeSegTextSelected: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  partialPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(254, 243, 199, 0.95)",
  },
  partialPillText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#B45309",
  },
  tabBar: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(36, 0, 71, 0.14)",
    marginTop: 2,
  },
  tabBtn: {
    flex: 1,
    paddingTop: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  tabText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    paddingBottom: 10,
  },
  tabTextSelected: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  tabIndicator: {
    height: 2.5,
    width: "64%",
    borderRadius: 2,
    backgroundColor: "transparent",
  },
  tabIndicatorActive: {
    backgroundColor: GLASS_PURPLE,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 4,
    gap: 10,
  },
  tabStack: {
    gap: 10,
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
  activeSosCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  activeSosBody: {
    flex: 1,
  },
  activeSosTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_RED,
  },
  activeSosSub: {
    fontSize: 12,
    color: GLASS_INK,
    marginTop: 1,
  },
  activeSosAction: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_RED,
  },
  takeawayCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F5F2FC",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  takeawayIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  takeawayText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600",
    color: GLASS_INK,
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
    fontSize: 21,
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
    marginBottom: 10,
  },
  cardHeaderRowCompact: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  dayLegendSpacing: {
    marginTop: 4,
    marginBottom: 10,
  },
  cardTitleCol: {
    flexShrink: 1,
    gap: 1,
  },
  cardMetaNote: {
    fontSize: 11,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  cardSubHint: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    fontWeight: "500",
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
  dayChartRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 4,
  },
  dayChartRowScroll: {
    gap: 6,
    paddingRight: 4,
  },
  dayCol: {
    flex: 1,
    alignItems: "center",
    minWidth: 32,
    paddingVertical: 4,
    borderRadius: 10,
  },
  dayColScroll: {
    flex: 0,
    width: 38,
  },
  dayColSelected: {
    backgroundColor: "#F5F2FC",
  },
  dayColDimmed: {
    opacity: 0.34,
  },
  dayBarCount: {
    fontSize: 10.5,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    height: 15,
    fontVariant: ["tabular-nums"],
  },
  dayBarCountSelected: {
    color: GLASS_PURPLE,
  },
  dayBarCountZero: {
    color: "transparent",
  },
  dayBarTrack: {
    height: 72,
    width: "72%",
    maxWidth: 26,
    justifyContent: "flex-end",
    alignItems: "stretch",
  },
  dayBarFill: {
    borderRadius: 6,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
    flexDirection: "column",
    gap: 1,
  },
  dayBarSeg: {
    width: "100%",
  },
  dayBarSegArrived: {
    backgroundColor: GLASS_GREEN,
  },
  dayBarSegLeft: {
    backgroundColor: LEFT_BLUE,
  },
  dayBarSegSos: {
    backgroundColor: GLASS_RED,
  },
  dayLegendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 2,
  },
  dayLegendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  dayLegendText: {
    fontSize: 11,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
  },
  dayDetailCountText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
  },
  dayBarEmpty: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(59, 58, 62, 0.10)",
  },
  dayLabelTop: {
    fontSize: 9.5,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 5,
  },
  dayLabelBottom: {
    fontSize: 9.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  dayLabelSelected: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  dayDetailStrip: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "#F5F2FC",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  dayDetailTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  dayDetailMeta: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_PURPLE,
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
  hereNowStrip: {
    gap: 6,
    paddingTop: 6,
  },
  hereNowChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.10)",
  },
  hereNowDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: GLASS_GREEN,
  },
  hereNowName: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
    maxWidth: 180,
  },
  timeBar: {
    flexDirection: "row",
    height: 12,
    borderRadius: 6,
    overflow: "hidden",
    backgroundColor: "rgba(124, 58, 237, 0.08)",
  },
  timeLegend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 9,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    fontWeight: "600",
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
  },
  placeRowBody: {
    flex: 1,
  },
  placeTitleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  placeRowTitle: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  placeTrack: {
    flexDirection: "row",
    height: 8,
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: "#F3F0F9",
    marginTop: 6,
  },
  placeRowMeta: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 4,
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
  quietFoot: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(36, 0, 71, 0.08)",
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
    gap: 10,
  },
  memberRowSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.09)",
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  avatarText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  memberRowBody: {
    flex: 1,
  },
  memberRowName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
  },
  memberRight: {
    alignItems: "flex-end",
    gap: 2,
  },
  memberLast: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  kindChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  kindChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
  },
  kindChipSelected: {
    backgroundColor: GLASS_PURPLE,
  },
  kindChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK,
  },
  kindChipTextSelected: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  timelineWrap: {
    gap: 10,
  },
  timelineGroup: {
    gap: 5,
  },
  timelineGroupLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    letterSpacing: 0.3,
    paddingHorizontal: 4,
  },
  timelineCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(36, 0, 71, 0.07)",
    marginLeft: 44,
  },
  eventRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    gap: 10,
  },
  eventRowSos: {
    backgroundColor: "rgba(239, 68, 68, 0.06)",
    marginHorizontal: -10,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  eventIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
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
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_INK,
    lineHeight: 18,
  },
  eventTime: {
    fontSize: 11.5,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  eventTimeActive: {
    color: GLASS_RED,
    fontWeight: "700",
  },
  listNote: {
    fontSize: 11,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    paddingHorizontal: 16,
  },
  logFooterWrap: {
    alignItems: "center",
    paddingVertical: 12,
    gap: 6,
  },
  footerErrorText: {
    fontSize: 11.5,
    color: GLASS_RED,
  },
  logRetryBtn: {
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  logRetryText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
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
