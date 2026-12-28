/**
 * Pure aggregation for circle/place activity analytics.
 *
 * Input is the cumulative set of already-loaded `get_circle_activity` rows
 * (newest-first pages of 100, see useActivityEvents). Everything here is a
 * pure function of that set plus an explicit `nowMs`, so it is unit-testable
 * in plain Node (see __tests__/activityInsights.test.mjs) following the
 * history/dayStory.ts precedent.
 *
 * Honesty rules built into the shape:
 * - `coverage` always reports how much was loaded and whether it reaches the
 *   start of the selected range; KPIs are only "full range" totals then.
 * - Visit pairing runs over *all* loaded events (an arrival just before the
 *   range can still pair with a departure inside it), but dwell is only
 *   attributed to visits whose arrival falls inside the range.
 * - Open visits (arrived with no later left) never contribute dwell; the
 *   first-observation baseline can also leave orphan `left` events, which
 *   are counted in coverage but ignored for dwell.
 */

import type { CircleActivityItem } from "../types";

export const ACTIVITY_PAGE_SIZE = 100;

export type ActivityRangePreset = "24h" | "7d" | "30d";
export type ActivityKindFilter = "all" | "arrived" | "left" | "sos";

export const RANGE_MS: Record<ActivityRangePreset, number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};

export interface ActivityMemberLite {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
}

export interface ActivityPlaceLite {
  id: string;
  name: string;
}

export interface ActivityVisit {
  userId: string;
  actorName: string;
  placeId: string;
  placeName: string;
  arrivedAt: string;
  leftAt: string | null;
  dwellMs: number | null;
}

export interface PlaceActivityStats {
  placeId: string;
  placeName: string;
  arrivals: number;
  departures: number;
  sos: number;
  completedVisits: number;
  openVisits: number;
  totalDwellMs: number;
  avgDwellMs: number | null;
  longestDwellMs: number | null;
  uniqueMembers: number;
  lastAt: string | null;
  lastActorName: string | null;
}

export interface MemberActivityStats {
  userId: string;
  actorName: string;
  avatarUrl: string | null;
  arrivals: number;
  departures: number;
  sos: number;
  distinctPlaces: number;
  mostVisitedPlaceName: string | null;
  lastAt: string | null;
}

export interface VisitLengthBucket {
  id: string;
  label: string;
  count: number;
}

export interface SosSeriesPoint {
  eventKey: string;
  actorName: string;
  occurredAt: string;
  resolutionMs: number | null;
  active: boolean;
}

export interface DayActivityBucket {
  /** Local calendar day start (ms). */
  dayStartMs: number;
  label: string;
  arrived: number;
  left: number;
  sos: number;
  total: number;
}

export interface ActivityInsights {
  rangeStartMs: number;
  rangeEndMs: number;
  coverage: {
    loadedCount: number;
    oldestLoadedAt: string | null;
    newestLoadedAt: string | null;
    /** True when the backend has no older rows to give us. */
    exhausted: boolean;
    /** True when loaded data reaches (or passes) the range start. */
    coversRangeStart: boolean;
    orphanLeftCount: number;
  };
  /** Range + member/kind filtered events, newest-first. */
  filtered: CircleActivityItem[];
  kpis: {
    arrivals: number;
    departures: number;
    sos: number;
    activeSos: number;
    distinctMembers: number;
    distinctPlaces: number;
    completedVisits: number;
    openVisits: number;
  };
  sos: {
    total: number;
    active: number;
    resolved: number;
    avgResolutionMs: number | null;
    fastestResolutionMs: number | null;
  };
  perDay: DayActivityBucket[];
  perPlace: PlaceActivityStats[];
  perMember: MemberActivityStats[];
  /** Arrivals per local hour of day (index 0-23), from the filtered set. */
  hourHistogram: number[];
  /** Departures per local hour of day (index 0-23), from the filtered set. */
  hourDepartureHistogram: number[];
  peakHour: { hour: number; count: number } | null;
  /** Arrivals+departures per weekday, Monday-first (index 0 = Monday). */
  weekdayHistogram: number[];
  /** Completed visits grouped by how long they lasted. */
  visitLengthBuckets: VisitLengthBucket[];
  /** SOS events in the range, oldest first, with time to resolve. */
  sosSeries: SosSeriesPoint[];
  /** Same filters applied to the equal length window before this range. */
  previousPeriod: {
    arrivals: number;
    departures: number;
    sos: number;
    coversPrior: boolean;
    priorStartMs: number;
  };
  openVisits: ActivityVisit[];
}

export interface BuildActivityInsightsOptions {
  nowMs: number;
  preset: ActivityRangePreset;
  exhausted?: boolean;
  placeId?: string | null;
  memberUserId?: string | null;
  kindFilter?: ActivityKindFilter;
  members?: ActivityMemberLite[];
  places?: ActivityPlaceLite[];
}

function occurredMs(event: CircleActivityItem): number {
  return Date.parse(event.occurredAt);
}

function isValidEvent(event: CircleActivityItem): boolean {
  return Number.isFinite(occurredMs(event)) && Boolean(event.eventKey);
}

/** Newest-first ordering used by the feed RPC: occurredAt desc, eventKey desc. */
export function compareActivityDesc(
  a: CircleActivityItem,
  b: CircleActivityItem,
): number {
  const byTime = occurredMs(b) - occurredMs(a);
  if (byTime !== 0) return byTime;
  if (a.eventKey === b.eventKey) return 0;
  return a.eventKey < b.eventKey ? 1 : -1;
}

/** Merge a freshly fetched older page into the loaded set, deduped by eventKey. */
export function mergeActivityPages(
  existing: CircleActivityItem[],
  page: CircleActivityItem[],
): CircleActivityItem[] {
  const byKey = new Map<string, CircleActivityItem>();
  for (const event of existing) {
    if (isValidEvent(event) && !byKey.has(event.eventKey)) {
      byKey.set(event.eventKey, event);
    }
  }
  for (const event of page) {
    if (isValidEvent(event) && !byKey.has(event.eventKey)) {
      byKey.set(event.eventKey, event);
    }
  }
  return [...byKey.values()].sort(compareActivityDesc);
}

export function startOfLocalDayMs(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Compact duration text: "45s", "12m", "1h 05m", "2d 3h". Null or invalid gives "-". */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "-";
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const minutes = totalMinutes % 60;
    return minutes > 0 ? `${totalHours}h ${String(minutes).padStart(2, "0")}m` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

interface PairResult {
  visits: ActivityVisit[];
  orphanLeftCount: number;
}

/**
 * Pair each `arrived` with the next `left` for the same (user, place),
 * processing chronologically. A second `arrived` while one is pending closes
 * the earlier visit as open (unbounded dwell is never invented). A `left`
 * with nothing pending is an orphan (e.g. first-observation baseline).
 */
function pairVisits(events: CircleActivityItem[]): PairResult {
  const chronological = events
    .filter((e) => isValidEvent(e) && e.eventKind !== "sos" && e.placeId)
    .sort((a, b) => {
      const byTime = occurredMs(a) - occurredMs(b);
      if (byTime !== 0) return byTime;
      return a.eventKey < b.eventKey ? -1 : a.eventKey > b.eventKey ? 1 : 0;
    });

  const visits: ActivityVisit[] = [];
  const pending = new Map<string, CircleActivityItem>();
  let orphanLeftCount = 0;

  for (const event of chronological) {
    const key = `${event.userId}::${event.placeId}`;
    if (event.eventKind === "arrived") {
      const previous = pending.get(key);
      if (previous) {
        visits.push(toVisit(previous, null));
      }
      pending.set(key, event);
    } else {
      const arrived = pending.get(key);
      if (!arrived) {
        orphanLeftCount += 1;
        continue;
      }
      pending.delete(key);
      visits.push(toVisit(arrived, event));
    }
  }
  for (const arrived of pending.values()) {
    visits.push(toVisit(arrived, null));
  }
  visits.sort((a, b) => Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt));
  return { visits, orphanLeftCount };
}

function toVisit(arrived: CircleActivityItem, left: CircleActivityItem | null): ActivityVisit {
  const dwellMs =
    left != null ? Math.max(0, occurredMs(left) - occurredMs(arrived)) : null;
  return {
    userId: arrived.userId,
    actorName: arrived.actorName,
    placeId: arrived.placeId ?? "",
    placeName: arrived.placeName ?? "a place",
    arrivedAt: arrived.occurredAt,
    leftAt: left?.occurredAt ?? null,
    dwellMs,
  };
}

export function buildActivityInsights(
  events: CircleActivityItem[],
  options: BuildActivityInsightsOptions,
): ActivityInsights {
  const {
    nowMs,
    preset,
    exhausted = false,
    placeId = null,
    memberUserId = null,
    kindFilter = "all",
    members = [],
    places = [],
  } = options;

  const rangeStartMs = nowMs - RANGE_MS[preset];
  const sortedDesc = events.filter(isValidEvent).sort(compareActivityDesc);
  const oldest = sortedDesc[sortedDesc.length - 1] ?? null;
  const oldestMs = oldest ? occurredMs(oldest) : null;
  const coversRangeStart = exhausted || (oldestMs != null && oldestMs <= rangeStartMs);

  const pairs = pairVisits(sortedDesc);
  const visitsInRange = pairs.visits.filter((visit) => {
    const arrivedMs = Date.parse(visit.arrivedAt);
    return (
      arrivedMs >= rangeStartMs &&
      arrivedMs <= nowMs &&
      (!placeId || visit.placeId === placeId) &&
      (!memberUserId || visit.userId === memberUserId)
    );
  });

  const inRange = (event: CircleActivityItem): boolean => {
    const ms = occurredMs(event);
    return ms >= rangeStartMs && ms <= nowMs && (!placeId || event.placeId === placeId);
  };
  const rangeEvents = sortedDesc.filter(inRange);
  const filtered = rangeEvents.filter((event) => {
    if (memberUserId && event.userId !== memberUserId) return false;
    if (kindFilter !== "all" && event.eventKind !== kindFilter) return false;
    return true;
  });

  const placeNameById = new Map<string, string>();
  for (const place of places) placeNameById.set(place.id, place.name);

  // --- KPIs (filtered set) ---
  let arrivals = 0;
  let departures = 0;
  let sosCount = 0;
  let activeSos = 0;
  const memberIds = new Set<string>();
  const placeIds = new Set<string>();
  for (const event of filtered) {
    memberIds.add(event.userId);
    if (event.placeId) placeIds.add(event.placeId);
    if (event.eventKind === "arrived") arrivals += 1;
    else if (event.eventKind === "left") departures += 1;
    else {
      sosCount += 1;
      if (!event.resolvedAt) activeSos += 1;
    }
  }
  const openVisits = visitsInRange.filter((visit) => visit.leftAt == null);

  // --- SOS summary (range set, before member/kind view filters) ---
  let sosTotal = 0;
  let sosActive = 0;
  let resolutionSum = 0;
  let resolutionCount = 0;
  let fastestResolutionMs: number | null = null;
  for (const event of rangeEvents) {
    if (event.eventKind !== "sos") continue;
    sosTotal += 1;
    if (!event.resolvedAt) {
      sosActive += 1;
      continue;
    }
    const resolvedMs = Date.parse(event.resolvedAt);
    if (Number.isFinite(resolvedMs)) {
      const duration = Math.max(0, resolvedMs - occurredMs(event));
      resolutionSum += duration;
      resolutionCount += 1;
      fastestResolutionMs =
        fastestResolutionMs == null ? duration : Math.min(fastestResolutionMs, duration);
    }
  }

  // --- Per-day buckets (zero-filled calendar days across the range) ---
  const perDay: DayActivityBucket[] = [];
  const bucketIndexByDay = new Map<number, number>();
  for (
    let dayStart = startOfLocalDayMs(rangeStartMs);
    dayStart <= startOfLocalDayMs(nowMs);
    dayStart += 86_400_000
  ) {
    bucketIndexByDay.set(dayStart, perDay.length);
    perDay.push({
      dayStartMs: dayStart,
      label: new Date(dayStart).toLocaleDateString([], {
        weekday: "short",
        day: "numeric",
      }),
      arrived: 0,
      left: 0,
      sos: 0,
      total: 0,
    });
  }
  const hourHistogram = new Array<number>(24).fill(0);
  const hourDepartureHistogram = new Array<number>(24).fill(0);
  const weekdayHistogram = new Array<number>(7).fill(0);
  for (const event of filtered) {
    const ms = occurredMs(event);
    const bucket = perDay[bucketIndexByDay.get(startOfLocalDayMs(ms)) ?? -1];
    if (bucket) {
      if (event.eventKind === "arrived") bucket.arrived += 1;
      else if (event.eventKind === "left") bucket.left += 1;
      else bucket.sos += 1;
      bucket.total += 1;
    }
    const date = new Date(ms);
    if (event.eventKind === "arrived") hourHistogram[date.getHours()] += 1;
    if (event.eventKind === "left") hourDepartureHistogram[date.getHours()] += 1;
    if (event.eventKind !== "sos") {
      // JS: Sunday = 0 … Saturday = 6. Convert to Monday-first.
      weekdayHistogram[(date.getDay() + 6) % 7] += 1;
    }
  }
  let peakHour: ActivityInsights["peakHour"] = null;
  hourHistogram.forEach((count, hour) => {
    if (count > 0 && (!peakHour || count > peakHour.count)) {
      peakHour = { hour, count };
    }
  });

  // --- Per-place (range set; seeded with zero rows for known places) ---
  const placeStats = new Map<string, PlaceActivityStats & { memberSet: Set<string> }>();
  const ensurePlace = (id: string, name: string): PlaceActivityStats & { memberSet: Set<string> } => {
    let stats = placeStats.get(id);
    if (!stats) {
      stats = {
        placeId: id,
        placeName: name,
        arrivals: 0,
        departures: 0,
        sos: 0,
        completedVisits: 0,
        openVisits: 0,
        totalDwellMs: 0,
        avgDwellMs: null,
        longestDwellMs: null,
        uniqueMembers: 0,
        lastAt: null,
        lastActorName: null,
        memberSet: new Set<string>(),
      };
      placeStats.set(id, stats);
    }
    return stats;
  };
  if (!placeId) {
    for (const place of places) ensurePlace(place.id, place.name);
  }
  for (const event of rangeEvents) {
    if (!event.placeId) continue;
    const stats = ensurePlace(
      event.placeId,
      event.placeName ?? placeNameById.get(event.placeId) ?? "a place",
    );
    stats.memberSet.add(event.userId);
    if (event.eventKind === "arrived") stats.arrivals += 1;
    else if (event.eventKind === "left") stats.departures += 1;
    else stats.sos += 1;
    if (stats.lastAt == null || occurredMs(event) > Date.parse(stats.lastAt)) {
      stats.lastAt = event.occurredAt;
      stats.lastActorName = event.actorName;
    }
  }
  for (const visit of visitsInRange) {
    const stats = ensurePlace(visit.placeId, visit.placeName);
    if (visit.dwellMs != null) {
      stats.completedVisits += 1;
      stats.totalDwellMs += visit.dwellMs;
      stats.longestDwellMs =
        stats.longestDwellMs == null
          ? visit.dwellMs
          : Math.max(stats.longestDwellMs, visit.dwellMs);
    } else {
      stats.openVisits += 1;
    }
  }
  const perPlace: PlaceActivityStats[] = [...placeStats.values()]
    .map(({ memberSet, ...stats }) => ({
      ...stats,
      uniqueMembers: memberSet.size,
      avgDwellMs:
        stats.completedVisits > 0
          ? Math.round(stats.totalDwellMs / stats.completedVisits)
          : null,
    }))
    .sort((a, b) => {
      const byArrivals = b.arrivals - a.arrivals;
      if (byArrivals !== 0) return byArrivals;
      return a.placeName.localeCompare(b.placeName);
    });

  // --- Per-member (range set; seeded with zero rows for known members) ---
  const memberNameById = new Map<string, ActivityMemberLite>();
  for (const member of members) memberNameById.set(member.userId, member);
  interface MemberAccum extends MemberActivityStats {
    placeSet: Set<string>;
    arrivedPlaceCounts: Map<string, number>;
  }
  const memberStats = new Map<string, MemberAccum>();
  const ensureMember = (userId: string, name: string, avatarUrl: string | null): MemberAccum => {
    let stats = memberStats.get(userId);
    if (!stats) {
      stats = {
        userId,
        actorName: name,
        avatarUrl,
        arrivals: 0,
        departures: 0,
        sos: 0,
        distinctPlaces: 0,
        mostVisitedPlaceName: null,
        lastAt: null,
        placeSet: new Set<string>(),
        arrivedPlaceCounts: new Map<string, number>(),
      };
      memberStats.set(userId, stats);
    }
    return stats;
  };
  for (const member of members) {
    ensureMember(member.userId, member.displayName || "Someone", member.avatarUrl ?? null);
  }
  for (const event of rangeEvents) {
    const known = memberNameById.get(event.userId);
    const stats = ensureMember(
      event.userId,
      known?.displayName || event.actorName,
      known?.avatarUrl ?? event.actorAvatarUrl,
    );
    if (event.eventKind === "arrived") {
      stats.arrivals += 1;
      if (event.placeId) {
        const label = event.placeName ?? placeNameById.get(event.placeId) ?? "a place";
        stats.arrivedPlaceCounts.set(
          label,
          (stats.arrivedPlaceCounts.get(label) ?? 0) + 1,
        );
      }
    } else if (event.eventKind === "left") {
      stats.departures += 1;
    } else {
      stats.sos += 1;
    }
    if (event.placeId) stats.placeSet.add(event.placeId);
    if (stats.lastAt == null || occurredMs(event) > Date.parse(stats.lastAt)) {
      stats.lastAt = event.occurredAt;
    }
  }
  const perMember: MemberActivityStats[] = [...memberStats.values()]
    .map(({ placeSet, arrivedPlaceCounts, ...stats }) => {
      let mostVisitedPlaceName: string | null = null;
      let best = 0;
      for (const [label, count] of arrivedPlaceCounts) {
        if (count > best) {
          best = count;
          mostVisitedPlaceName = label;
        }
      }
      return { ...stats, distinctPlaces: placeSet.size, mostVisitedPlaceName };
    })
    .sort((a, b) => {
      const byActivity = b.arrivals + b.departures + b.sos - (a.arrivals + a.departures + a.sos);
      if (byActivity !== 0) return byActivity;
      return a.actorName.localeCompare(b.actorName);
    });

  // Visit length buckets from completed visits in the range.
  const bucketDefs = [
    { id: "under15", label: "Under 15 min", maxMs: 15 * 60_000 },
    { id: "15to60", label: "15 to 60 min", maxMs: 3_600_000 },
    { id: "1to3h", label: "1 to 3 h", maxMs: 10_800_000 },
    { id: "over3h", label: "Over 3 h", maxMs: null as number | null },
  ];
  const visitLengthBuckets: VisitLengthBucket[] = bucketDefs.map((def) => ({
    id: def.id,
    label: def.label,
    count: 0,
  }));
  for (const visit of visitsInRange) {
    if (visit.dwellMs == null) continue;
    const index = bucketDefs.findIndex(
      (def) => def.maxMs == null || visit.dwellMs! < def.maxMs,
    );
    if (index >= 0) visitLengthBuckets[index].count += 1;
  }

  // SOS resolution series, oldest first, from the range set.
  const sosSeries: SosSeriesPoint[] = rangeEvents
    .filter((event) => event.eventKind === "sos")
    .sort((a, b) => occurredMs(a) - occurredMs(b))
    .map((event) => {
      if (!event.resolvedAt) {
        return {
          eventKey: event.eventKey,
          actorName: event.actorName,
          occurredAt: event.occurredAt,
          resolutionMs: null,
          active: true,
        };
      }
      const resolvedMs = Date.parse(event.resolvedAt);
      return {
        eventKey: event.eventKey,
        actorName: event.actorName,
        occurredAt: event.occurredAt,
        resolutionMs: Number.isFinite(resolvedMs)
          ? Math.max(0, resolvedMs - occurredMs(event))
          : null,
        active: false,
      };
    });

  // Previous period with the same place, member and kind filters.
  const priorStartMs = rangeStartMs - (nowMs - rangeStartMs);
  let priorArrivals = 0;
  let priorDepartures = 0;
  let priorSos = 0;
  for (const event of sortedDesc) {
    const ms = occurredMs(event);
    if (ms < priorStartMs || ms >= rangeStartMs) continue;
    if (placeId && event.placeId !== placeId) continue;
    if (memberUserId && event.userId !== memberUserId) continue;
    if (kindFilter !== "all" && event.eventKind !== kindFilter) continue;
    if (event.eventKind === "arrived") priorArrivals += 1;
    else if (event.eventKind === "left") priorDepartures += 1;
    else priorSos += 1;
  }
  const previousPeriod = {
    arrivals: priorArrivals,
    departures: priorDepartures,
    sos: priorSos,
    coversPrior: exhausted || (oldestMs != null && oldestMs <= priorStartMs),
    priorStartMs,
  };

  return {
    rangeStartMs,
    rangeEndMs: nowMs,
    coverage: {
      loadedCount: sortedDesc.length,
      oldestLoadedAt: oldest?.occurredAt ?? null,
      newestLoadedAt: sortedDesc[0]?.occurredAt ?? null,
      exhausted,
      coversRangeStart,
      orphanLeftCount: pairs.orphanLeftCount,
    },
    filtered,
    kpis: {
      arrivals,
      departures,
      sos: sosCount,
      activeSos,
      distinctMembers: memberIds.size,
      distinctPlaces: placeIds.size,
      completedVisits: visitsInRange.filter((visit) => visit.dwellMs != null).length,
      openVisits: openVisits.length,
    },
    sos: {
      total: sosTotal,
      active: sosActive,
      resolved: sosTotal - sosActive,
      avgResolutionMs:
        resolutionCount > 0 ? Math.round(resolutionSum / resolutionCount) : null,
      fastestResolutionMs,
    },
    perDay,
    perPlace,
    perMember,
    hourHistogram,
    hourDepartureHistogram,
    peakHour,
    weekdayHistogram,
    visitLengthBuckets,
    sosSeries,
    previousPeriod,
    openVisits: [...openVisits].sort(
      (a, b) => Date.parse(b.arrivedAt) - Date.parse(a.arrivedAt),
    ),
  };
}
