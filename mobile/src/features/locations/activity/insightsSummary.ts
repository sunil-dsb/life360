import { supabase } from "@/lib/supabase";
import {
  RANGE_MS,
  type ActivityRangePreset,
  type ActivityVisit,
  type MemberActivityStats,
  type PlaceActivityStats,
} from "./activityInsights";

export interface ServerActiveSos {
  eventKey: string;
  sourceEventId: string;
  userId: string;
  actorName: string;
  placeId: string | null;
  placeName: string | null;
  occurredAt: string;
  lat: number | null;
  lng: number | null;
}

export interface ServerLastEvent {
  actorName: string;
  eventKind: "arrived" | "left" | "sos";
  placeName: string | null;
  occurredAt: string;
}

export interface ServerDayPartCounts {
  morningIn: number;
  morningOut: number;
  afternoonIn: number;
  afternoonOut: number;
  eveningIn: number;
  eveningOut: number;
  nightIn: number;
  nightOut: number;
}

export interface ServerDayBucket {
  dayKey: string; // YYYY-MM-DD in client timezone
  dayStartMs: number;
  arrived: number;
  left: number;
  sos: number;
  total: number;
  dayParts?: ServerDayPartCounts | null;
}

export interface ServerVisitorStats {
  userId: string;
  actorName: string;
  avatarUrl: string | null;
  visitCount: number;
  completedCount: number;
  totalDwellMs: number;
  sos: number;
  lastAt: string | null;
}

export interface InsightsSummary {
  rangeStartMs: number;
  rangeEndMs: number;
  totalEvents: number;
  totalVisits: number;
  totalMembers: number;
  kpis: {
    arrivals: number;
    departures: number;
    sos: number;
    activeSos: number;
    distinctMembers: number;
    distinctPlaces: number;
    completedVisits: number;
    avgSosResolutionMs: number | null;
  };
  perDay: ServerDayBucket[];
  hourArrivals: number[];
  hourDepartures: number[];
  perPlace: PlaceActivityStats[];
  perMember: MemberActivityStats[];
  visitors: ServerVisitorStats[];
  recentVisits: ActivityVisit[];
  activeSos: ServerActiveSos[];
  lastEvent: ServerLastEvent | null;
}

function dayKeyToLocalStartMs(dayKey: string): number {
  const parts = dayKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return Date.now();
  }
  return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
}

function getClientTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    /could not find the function|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Fetches exact server-side aggregated insights via migration 0035.
 * Returns `null` when the RPC is not deployed yet so callers seamlessly
 * fall back to client-side aggregation over `get_circle_activity`.
 */
export async function fetchCircleInsightsSummary(params: {
  circleId: string;
  placeId?: string | null;
  preset: ActivityRangePreset;
  memberUserId?: string | null;
  nowMs?: number;
}): Promise<InsightsSummary | null> {
  const endMs = params.nowMs ?? Date.now();
  const startMs = endMs - RANGE_MS[params.preset];
  const { data, error } = await supabase.rpc("get_circle_insights_summary", {
    p_circle_id: params.circleId,
    p_place_id: params.placeId ?? null,
    p_since: new Date(startMs).toISOString(),
    p_until: new Date(endMs).toISOString(),
    p_member_user_id: params.memberUserId ?? null,
    p_tz: getClientTimezone(),
  });

  if (error) {
    if (isMissingRpcError(error)) return null;
    throw new Error(error.message || "Could not load insights summary.");
  }
  if (!data || typeof data !== "object") return null;

  const raw = data as Record<string, any>;
  const k = raw.kpis ?? {};
  const perDayRaw = Array.isArray(raw.perDay) ? raw.perDay : [];
  const perPlaceRaw = Array.isArray(raw.perPlace) ? raw.perPlace : [];
  const perMemberRaw = Array.isArray(raw.perMember) ? raw.perMember : [];
  const recentVisitsRaw = Array.isArray(raw.recentVisits) ? raw.recentVisits : [];
  const activeSosRaw = Array.isArray(raw.activeSos) ? raw.activeSos : [];
  const hourArrivals = Array.isArray(raw.hourArrivals) && raw.hourArrivals.length === 24
    ? raw.hourArrivals.map((n: unknown) => Number(n) || 0)
    : new Array<number>(24).fill(0);
  const hourDepartures = Array.isArray(raw.hourDepartures) && raw.hourDepartures.length === 24
    ? raw.hourDepartures.map((n: unknown) => Number(n) || 0)
    : new Array<number>(24).fill(0);

  return {
    rangeStartMs: Date.parse(raw.rangeStart) || startMs,
    rangeEndMs: Date.parse(raw.rangeEnd) || endMs,
    totalEvents: Number(raw.totalEvents) || 0,
    totalVisits: Number(raw.totalVisits) || 0,
    totalMembers: Number(raw.totalMembers) || 0,
    kpis: {
      arrivals: Number(k.arrivals) || 0,
      departures: Number(k.departures) || 0,
      sos: Number(k.sos) || 0,
      activeSos: Number(k.activeSos) || 0,
      distinctMembers: Number(k.distinctMembers) || 0,
      distinctPlaces: Number(k.distinctPlaces) || 0,
      completedVisits: Number(k.completedVisits) || 0,
      avgSosResolutionMs:
        k.avgSosResolutionMs != null ? Number(k.avgSosResolutionMs) : null,
    },
    perDay: perDayRaw.map((row: any) => ({
      dayKey: String(row.dayKey ?? ""),
      dayStartMs: dayKeyToLocalStartMs(String(row.dayKey ?? "")),
      arrived: Number(row.arrived) || 0,
      left: Number(row.left) || 0,
      sos: Number(row.sos) || 0,
      total: Number(row.total) || 0,
      dayParts:
        row.dayParts && typeof row.dayParts === "object"
          ? {
              morningIn: Number(row.dayParts.morningIn) || 0,
              morningOut: Number(row.dayParts.morningOut) || 0,
              afternoonIn: Number(row.dayParts.afternoonIn) || 0,
              afternoonOut: Number(row.dayParts.afternoonOut) || 0,
              eveningIn: Number(row.dayParts.eveningIn) || 0,
              eveningOut: Number(row.dayParts.eveningOut) || 0,
              nightIn: Number(row.dayParts.nightIn) || 0,
              nightOut: Number(row.dayParts.nightOut) || 0,
            }
          : null,
    })),
    hourArrivals,
    hourDepartures,
    perPlace: perPlaceRaw.map((row: any) => ({
      placeId: String(row.placeId ?? ""),
      placeName: String(row.placeName ?? "Place"),
      arrivals: Number(row.arrivals) || 0,
      departures: Number(row.departures) || 0,
      sos: Number(row.sos) || 0,
      completedVisits: Number(row.completedVisits) || 0,
      openVisits: Number(row.openVisits) || 0,
      totalDwellMs: Number(row.totalDwellMs) || 0,
      avgDwellMs: row.avgDwellMs != null ? Number(row.avgDwellMs) : null,
      longestDwellMs:
        row.longestDwellMs != null ? Number(row.longestDwellMs) : null,
      uniqueMembers: Number(row.uniqueMembers) || 0,
      lastAt: row.lastAt ?? null,
      lastActorName: null,
    })),
    perMember: perMemberRaw.map((row: any) => ({
      userId: String(row.userId ?? ""),
      actorName: String(row.actorName ?? "Someone"),
      avatarUrl: row.avatarUrl ?? null,
      arrivals: Number(row.arrivals) || 0,
      departures: Number(row.departures) || 0,
      sos: Number(row.sos) || 0,
      distinctPlaces: Number(row.distinctPlaces) || 0,
      mostVisitedPlaceName: row.mostVisitedPlaceName ?? null,
      lastAt: row.lastAt ?? null,
    })),
    visitors: perMemberRaw
      .filter(
        (row: any) =>
          (Number(row.arrivals) || 0) +
            (Number(row.departures) || 0) +
            (Number(row.sos) || 0) >
          0,
      )
      .map((row: any) => ({
        userId: String(row.userId ?? ""),
        actorName: String(row.actorName ?? "Someone"),
        avatarUrl: row.avatarUrl ?? null,
        visitCount: Number(row.visitCount) || 0,
        completedCount: Number(row.completedCount) || 0,
        totalDwellMs: Number(row.totalDwellMs) || 0,
        sos: Number(row.sos) || 0,
        lastAt: row.lastAt ?? null,
      }))
      .sort(
        (a: ServerVisitorStats, b: ServerVisitorStats) =>
          b.totalDwellMs - a.totalDwellMs ||
          b.visitCount - a.visitCount ||
          a.actorName.localeCompare(b.actorName),
      ),
    recentVisits: recentVisitsRaw.map((row: any) => ({
      userId: String(row.userId ?? ""),
      actorName: String(row.actorName ?? "Someone"),
      placeId: String(row.placeId ?? ""),
      placeName: String(row.placeName ?? "Place"),
      arrivedAt: String(row.arrivedAt ?? ""),
      leftAt: row.leftAt ?? null,
      dwellMs: row.dwellMs != null ? Number(row.dwellMs) : null,
    })),
    activeSos: activeSosRaw.map((row: any) => ({
      eventKey: String(row.eventKey ?? ""),
      sourceEventId: String(row.sourceEventId ?? ""),
      userId: String(row.userId ?? ""),
      actorName: String(row.actorName ?? "Someone"),
      placeId: row.placeId ?? null,
      placeName: row.placeName ?? null,
      occurredAt: String(row.occurredAt ?? ""),
      lat: row.lat != null ? Number(row.lat) : null,
      lng: row.lng != null ? Number(row.lng) : null,
    })),
    lastEvent: raw.lastEvent
      ? {
          actorName: String(raw.lastEvent.actorName ?? "Someone"),
          eventKind:
            raw.lastEvent.eventKind === "arrived" ||
            raw.lastEvent.eventKind === "left" ||
            raw.lastEvent.eventKind === "sos"
              ? raw.lastEvent.eventKind
              : "arrived",
          placeName: raw.lastEvent.placeName ?? null,
          occurredAt: String(raw.lastEvent.occurredAt ?? ""),
        }
      : null,
  };
}
