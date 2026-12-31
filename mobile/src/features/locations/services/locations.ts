import { getCurrentUserId, requireUserId, supabase, throwIfError } from "@/lib/supabase";
import { haversineMeters, iconForKind, placeKindFromName } from "@/features/locations/utils/geo";
import type { CircleActivityItem, HistoryPoint, LiveLocationRow, LocationPoint, MemberPresence, Place, PlaceEvent } from "../types";

export type { LocationPoint };

const OFFLINE_MS = 10 * 60 * 1000;
const STAY_GAP_MS = 45 * 60 * 1000;
const MOVING_SPEED_MPS = 1.5;
const DEFAULT_STAY_RADIUS_M = 120;

type DbPlace = {
  id: string;
  circle_id: string;
  name: string;
  lat: number;
  lng: number;
  radius_meters: number;
  assigned_to_all?: boolean | null;
};

function optionalFiniteNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function toBatteryLevel(value: unknown): number | null {
  const n = optionalFiniteNumber(value);
  return n != null && n >= 0 && n <= 100 ? Math.round(n) : null;
}

function toSpeedMps(value: unknown): number | null {
  const n = optionalFiniteNumber(value);
  return n != null && n >= 0 && n < 200 ? n : null;
}

function toAccuracyMeters(value: unknown): number | null {
  const n = optionalFiniteNumber(value);
  return n != null && n >= 0 && n < 10000 ? n : null;
}

function toChargingFlag(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return null;
}

function toHistoryPoint(row: any): HistoryPoint {
  return {
    id: Number(row.id),
    userId: row.user_id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    batteryLevel: toBatteryLevel(row.battery_level),
    speedMps: toSpeedMps(row.speed_mps),
    accuracyMeters: toAccuracyMeters(row.accuracy_meters),
    isCharging: toChargingFlag(row.is_charging),
    recordedAt: row.recorded_at,
  };
}

/**
 * Atomic, idempotent location ingest (Supabase migration 0007).
 * The RPC writes history, advances the live pin only when the batch is newer,
 * and returns duplicate counts so retries are safe.
 */
export async function sendLocationsBatch(points: LocationPoint[]) {
  await requireUserId();
  if (!points || points.length === 0) return { pointsInserted: 0 };

  const ordered = [...points].sort(
    (a, b) => new Date(a.recordedAt ?? 0).getTime() - new Date(b.recordedAt ?? 0).getTime()
  );

  const { data, error } = await supabase.rpc("ingest_location_batch", {
    p_points: ordered,
  });
  if (error) {
    const err = new Error(error.message) as Error & { code?: string; details?: string };
    err.code = (error as any).code;
    err.details = (error as any).details;
    throw err;
  }

  const result = (data ?? {}) as {
    accepted?: number;
    inserted?: number;
    duplicates?: number;
  };
  return {
    pointsInserted: result.inserted ?? ordered.length,
    pointsAccepted: result.accepted ?? ordered.length,
    duplicates: result.duplicates ?? 0,
  };
}

export interface ReportPlaceEventInput {
  clientEventId: string;
  placeId: string;
  eventType: "arrived" | "left";
  /** Epoch milliseconds. */
  occurredAt: number;
  lat: number;
  lng: number;
  accuracy: number | null;
  isPassThrough?: boolean;
}

export interface ReportPlaceEventResult {
  status: "created" | "duplicate" | "ignored";
  eventId?: number | string | null;
  reason?: string;
}

/**
 * Phone-detected arrival/departure (migration 0025). The RPC is idempotent on
 * clientEventId, updates place_states, and existing triggers fan out the inbox
 * row + FCM push from the inserted place_events row.
 */
export async function reportPlaceEvent(
  event: ReportPlaceEventInput
): Promise<ReportPlaceEventResult> {
  await requireUserId();
  const { data, error } = await supabase.rpc("report_place_event", {
    p_client_event_id: event.clientEventId,
    p_place_id: event.placeId,
    p_event_type: event.eventType,
    p_occurred_at: new Date(event.occurredAt).toISOString(),
    p_lat: event.lat,
    p_lng: event.lng,
    p_accuracy_meters: event.accuracy ?? null,
    p_is_pass_through: event.isPassThrough === true,
  });
  if (error) {
    const err = new Error(error.message) as Error & { code?: string; details?: string };
    err.code = (error as any).code;
    err.details = (error as any).details;
    throw err;
  }
  const result = (data ?? {}) as Record<string, unknown>;
  const status =
    result.status === "duplicate"
      ? "duplicate"
      : result.status === "ignored"
        ? "ignored"
        : "created";
  return {
    status,
    eventId:
      typeof result.eventId === "number" || typeof result.eventId === "string"
        ? result.eventId
        : null,
    reason: typeof result.reason === "string" ? result.reason : undefined,
  };
}

// PostgREST caps a single response (1000 rows by default), while a full day of
// 3-second sampling is routinely several thousand points. Page through the
// range in fixed-size chunks so callers always get every point.
const HISTORY_PAGE_SIZE = 1000;
const HISTORY_MAX_PAGES = 50;

async function fetchHistoryRange(
  userId: string,
  start: Date,
  end: Date,
): Promise<HistoryPoint[]> {
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const rows: HistoryPoint[] = [];

  for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
    const from = page * HISTORY_PAGE_SIZE;
    const to = from + HISTORY_PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from("location_history")
      .select("*")
      .eq("user_id", userId)
      .gte("recorded_at", startIso)
      .lt("recorded_at", endIso)
      .order("recorded_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    throwIfError(error);
    const batch = data ?? [];
    rows.push(...batch.map(toHistoryPoint));
    if (batch.length < HISTORY_PAGE_SIZE) break;
  }

  return rows;
}

export async function getUserHistory(userId: string, hours = 24): Promise<HistoryPoint[]> {
  const end = new Date();
  const start = new Date(end.getTime() - hours * 60 * 60 * 1000);
  return fetchHistoryRange(userId, start, end);
}

/** Every recorded point for a member within [dayStart, dayEnd). */
export async function getUserDayHistory(
  userId: string,
  dayStart: Date,
  dayEnd: Date,
): Promise<HistoryPoint[]> {
  return fetchHistoryRange(userId, dayStart, dayEnd);
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return (
    error.code === "PGRST202" ||
    /could not find the function|schema cache/i.test(message)
  );
}

/**
 * Fast path for the member history screen (migration 0016).
 *
 * One RPC returns the day's points as compact tuples
 * [lat, lng, epoch_ms, battery, speed, accuracy, charging], avoiding
 * PostgREST's 1,000-row pages. Trailing metric values are optional so an
 * older RPC (3-tuples) still works until migration 0018 is applied. Falls
 * back to the paged query when the RPC itself has not been deployed yet.
 */
export async function getMemberDayHistory(
  userId: string,
  dayStart: Date,
  dayEnd: Date,
  circleId?: string | null,
): Promise<HistoryPoint[]> {
  const startIso = dayStart.toISOString();
  const endIso = dayEnd.toISOString();

  let { data, error } = await supabase.rpc("get_member_day_history", {
    p_user_id: userId,
    p_start: startIso,
    p_end: endIso,
    p_circle_id: circleId ?? null,
  });

  if (error && isMissingRpcError(error)) {
    // Compatibility fallback while migration 0030 (4-arg RPC) is not deployed yet.
    const legacy = await supabase.rpc("get_member_day_history", {
      p_user_id: userId,
      p_start: startIso,
      p_end: endIso,
    });
    data = legacy.data;
    error = legacy.error;
  }

  if (error) {
    if (isMissingRpcError(error)) {
      return fetchHistoryRange(userId, dayStart, dayEnd);
    }
    const err = new Error(error.message) as Error & { code?: string; details?: string };
    err.code = (error as any).code;
    err.details = (error as any).details;
    throw err;
  }

  const tuples = Array.isArray((data as { points?: unknown } | null)?.points)
    ? ((data as { points: unknown[] }).points)
    : [];
  const points: HistoryPoint[] = [];
  for (let i = 0; i < tuples.length; i += 1) {
    const tuple = tuples[i];
    if (!Array.isArray(tuple) || tuple.length < 3) continue;
    const lat = Number(tuple[0]);
    const lng = Number(tuple[1]);
    const ms = Number(tuple[2]);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      !Number.isFinite(ms) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      continue;
    }
    points.push({
      id: i,
      userId,
      lat,
      lng,
      batteryLevel: toBatteryLevel(tuple[3]),
      speedMps: toSpeedMps(tuple[4]),
      accuracyMeters: toAccuracyMeters(tuple[5]),
      isCharging: toChargingFlag(tuple[6]),
      recordedAt: new Date(ms).toISOString(),
    });
  }
  return points;
}

function computePresence(args: {
  userId: string;
  live: LiveLocationRow | null;
  history: HistoryPoint[];
  places: DbPlace[];
  sharingPaused?: boolean;
  batterySharingPaused?: boolean;
  speedSharingPaused?: boolean;
}): MemberPresence {
  const {
    userId,
    live,
    history,
    places,
    sharingPaused = false,
    batterySharingPaused = false,
    speedSharingPaused = false,
  } = args;
  const now = Date.now();
  const latestHistory = history.length ? history[history.length - 1] : null;
  const lastSeenRaw = live?.updated_at ?? live?.recorded_at ?? latestHistory?.recordedAt ?? null;
  const lastSeenMs = lastSeenRaw ? new Date(lastSeenRaw).getTime() : NaN;
  const isStale = !lastSeenRaw || Number.isNaN(lastSeenMs) || now - lastSeenMs > OFFLINE_MS;

  const latestLat = live ? Number(live.lat) : latestHistory ? Number(latestHistory.lat) : NaN;
  const latestLng = live ? Number(live.lng) : latestHistory ? Number(latestHistory.lng) : NaN;

  let matched: DbPlace | null = null;
  let matchedDistance = Infinity;
  if (Number.isFinite(latestLat) && Number.isFinite(latestLng)) {
    for (const p of places) {
      const d = haversineMeters(latestLat, latestLng, Number(p.lat), Number(p.lng));
      const radius = Number(p.radius_meters) || DEFAULT_STAY_RADIUS_M;
      if (d <= radius && d < matchedDistance) {
        matched = p;
        matchedDistance = d;
      }
    }
  }

  // Keep movement status ("moving"/"idle"/"at_place") working internally from
  // coordinate delta, while never exposing numeric speedMps when paused.
  let speedMps = 0;
  if (
    !speedSharingPaused &&
    live?.speed_mps != null &&
    Number.isFinite(Number(live.speed_mps)) &&
    Number(live.speed_mps) >= 0
  ) {
    speedMps = Number(live.speed_mps);
  } else if (history.length >= 2) {
    const a = history[history.length - 1];
    const b = history[history.length - 2];
    const dt = (new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()) / 1000;
    if (dt > 0 && dt < 3600) {
      speedMps = haversineMeters(a.lat, a.lng, b.lat, b.lng) / dt;
    }
  }

  let since: string | null = null;
  let durationMinutes = 0;
  if (!isStale && Number.isFinite(latestLat) && Number.isFinite(latestLng) && history.length) {
    const radius = matched ? Number(matched.radius_meters) || DEFAULT_STAY_RADIUS_M : DEFAULT_STAY_RADIUS_M;
    const centerLat = matched ? Number(matched.lat) : latestLat;
    const centerLng = matched ? Number(matched.lng) : latestLng;
    const insideCurrent = haversineMeters(latestLat, latestLng, centerLat, centerLng) <= radius;

    if (insideCurrent) {
      let sinceMs = new Date(history[history.length - 1].recordedAt).getTime();
      let lastPoint = history[history.length - 1];
      for (let i = history.length - 2; i >= 0; i -= 1) {
        const p = history[i];
        const d = haversineMeters(p.lat, p.lng, centerLat, centerLng);
        const gapMs = new Date(lastPoint.recordedAt).getTime() - new Date(p.recordedAt).getTime();
        if (d > radius || gapMs > STAY_GAP_MS) break;
        sinceMs = new Date(p.recordedAt).getTime();
        lastPoint = p;
      }
      since = new Date(sinceMs).toISOString();
      durationMinutes = Math.max(0, Math.round((now - sinceMs) / 60000));
    }
  }

  const status: MemberPresence["status"] = isStale
    ? "offline"
    : speedMps > MOVING_SPEED_MPS
      ? "moving"
      : matched
        ? "at_place"
        : "idle";

  const place: Place | null = matched
    ? {
        id: matched.id,
        name: matched.name,
        kind: placeKindFromName(matched.name) as Place["kind"],
        icon: iconForKind(placeKindFromName(matched.name)),
        lat: Number(matched.lat),
        lng: Number(matched.lng),
        radiusMeters: Number(matched.radius_meters) || DEFAULT_STAY_RADIUS_M,
        distanceMeters: Number.isFinite(matchedDistance) ? Math.round(matchedDistance) : null,
      }
    : null;

  return {
    userId,
    status,
    place,
    since,
    durationMinutes,
    speedMps: speedSharingPaused ? 0 : Math.round(speedMps * 10) / 10,
    batteryLevel: batterySharingPaused
      ? null
      : (live?.battery_level ?? latestHistory?.batteryLevel ?? null),
    isCharging: batterySharingPaused ? false : (live?.is_charging ?? false),
    lastSeenAt: lastSeenRaw,
    isStale,
    sharingPaused,
    batterySharingPaused,
    speedSharingPaused,
  };
}

type TrackingRow = {
  user_id: string;
  updated_at: string | null;
  last_health_at: string | null;
  sampling_mode: "moving" | "stationary" | null;
  tracking_status: "live" | "stale" | "stopped_updating" | "offline";
  tracking_reason: "sharing_paused" | "permission_denied" | "service_stopped" | "no_recent_location" | null;
  battery_sharing_paused?: boolean;
  speed_sharing_paused?: boolean;
};

async function fetchTrackingStatus(
  circleId: string | null | undefined,
  userIds: string[]
): Promise<Map<string, TrackingRow>> {
  if (!circleId) return new Map();
  try {
    const { data, error } = await supabase.rpc("get_circle_member_status", {
      p_circle_id: circleId,
    });
    if (error) {
      // Migration 0008 may not be applied yet; presence still works with the
      // client-side stale calculation until it is.
      console.warn("Member tracking status unavailable:", error.message);
      return new Map();
    }
    const allowed = new Set(userIds);
    return new Map(
      ((data ?? []) as TrackingRow[])
        .filter((row) => allowed.has(row.user_id))
        .map((row) => [row.user_id, row])
    );
  } catch (e) {
    console.warn("Member tracking status unavailable:", e instanceof Error ? e.message : e);
    return new Map();
  }
}

async function findSharedCircleId(userId: string): Promise<string | null> {
  const me = await getCurrentUserId();
  if (!me) return null;
  const { data: mine } = await supabase
    .from("circle_members")
    .select("circle_id")
    .eq("user_id", me);
  const myCircleIds = (mine ?? []).map((row: any) => row.circle_id as string);
  if (myCircleIds.length === 0) return null;
  const { data: target } = await supabase
    .from("circle_members")
    .select("circle_id")
    .eq("user_id", userId)
    .in("circle_id", myCircleIds)
    .limit(1)
    .maybeSingle();
  return (target as any)?.circle_id ?? null;
}

async function buildPresences(userIds: string[], circleId?: string | null): Promise<MemberPresence[]> {
  if (userIds.length === 0) return [];

  const [me, trackingByUser] = await Promise.all([
    getCurrentUserId().catch(() => null),
    fetchTrackingStatus(circleId, userIds),
  ]);
  const since48 = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  // Never query raw live_locations/location_history for other members whose
  // sharing is paused in this circle (prevents leaks when sharing in another circle).
  const visibleUserIds = circleId
    ? userIds.filter((uid) => {
        if (me && uid === me) return true;
        return trackingByUser.get(uid)?.tracking_reason !== "sharing_paused";
      })
    : userIds;

  let placeCircleIds: string[] = [];
  if (circleId) {
    placeCircleIds = [circleId];
  } else {
    const { data: memberships } = await supabase
      .from("circle_members")
      .select("circle_id")
      .in("user_id", userIds);
    placeCircleIds = Array.from(new Set((memberships ?? []).map((m: any) => m.circle_id as string)));
  }

  const [
    { data: liveRows },
    { data: historyRows },
    { data: placeRows },
    { data: placeAssignmentRows },
    { data: profileRows },
  ] = await Promise.all([
    visibleUserIds.length > 0
      ? supabase.from("live_locations").select("*").in("user_id", visibleUserIds)
      : Promise.resolve({ data: [] as any[] }),
    visibleUserIds.length > 0
      ? supabase
          .from("location_history")
          .select("*")
          .in("user_id", visibleUserIds)
          .gte("recorded_at", since48)
          .order("recorded_at", { ascending: true })
      : Promise.resolve({ data: [] as any[] }),
    placeCircleIds.length
      ? supabase.from("places").select("*").in("circle_id", placeCircleIds)
      : Promise.resolve({ data: [] as any[] }),
    placeCircleIds.length
      ? supabase
          .from("place_assignments")
          .select("place_id, user_id")
          .in("circle_id", placeCircleIds)
      : Promise.resolve({ data: [] as any[] }),
    supabase.from("profiles").select("id, sharing_enabled").in("id", userIds),
  ]);

  const liveByUserId = new Map((liveRows ?? []).map((l: any) => [l.user_id, l as LiveLocationRow]));
  const historyByUserId = new Map<string, HistoryPoint[]>();
  for (const row of historyRows ?? []) {
    const point = toHistoryPoint(row);
    const arr = historyByUserId.get(point.userId) ?? [];
    arr.push(point);
    historyByUserId.set(point.userId, arr);
  }
  const places = (placeRows ?? []) as DbPlace[];
  const assignedMembersByPlace = new Map<string, Set<string>>();
  for (const row of placeAssignmentRows ?? []) {
    const placeId = String((row as any)?.place_id ?? "");
    const memberId = String((row as any)?.user_id ?? "");
    if (!placeId || !memberId) continue;
    const set = assignedMembersByPlace.get(placeId) ?? new Set<string>();
    set.add(memberId);
    assignedMembersByPlace.set(placeId, set);
  }
  const sharingPausedByUserId = new Map(
    (profileRows ?? []).map((p: any) => [p.id as string, p.sharing_enabled === false])
  );

  return userIds.map((userId) => {
    // Presence at a place is part of the place's assigned-member scope: an
    // unassigned member passing through it should not show as "at School".
    const memberPlaces = places.filter(
      (p) =>
        p.assigned_to_all !== false ||
        assignedMembersByPlace.get(p.id)?.has(userId) === true
    );
    const tracking = trackingByUser.get(userId);
    const circlePaused = tracking?.tracking_reason === "sharing_paused";
    const batterySharingPaused = tracking?.battery_sharing_paused === true;
    const speedSharingPaused = tracking?.speed_sharing_paused === true;
    const presence = computePresence({
      userId,
      live: !circlePaused || (me != null && userId === me)
        ? liveByUserId.get(userId) ?? null
        : null,
      history: !circlePaused || (me != null && userId === me)
        ? historyByUserId.get(userId) ?? []
        : [],
      places: memberPlaces,
      sharingPaused: (sharingPausedByUserId.get(userId) ?? false) || circlePaused,
      batterySharingPaused: me != null && userId === me ? false : batterySharingPaused,
      speedSharingPaused: me != null && userId === me ? false : speedSharingPaused,
    });
    if (!tracking) return presence;

    const trackingStopped =
      tracking.tracking_status === "stopped_updating" ||
      tracking.tracking_status === "offline";
    return {
      ...presence,
      sharingPaused: presence.sharingPaused || circlePaused,
      batterySharingPaused: presence.batterySharingPaused || batterySharingPaused,
      speedSharingPaused: presence.speedSharingPaused || speedSharingPaused,
      trackingStatus: tracking.tracking_status,
      trackingReason: tracking.tracking_reason,
      lastHealthAt: tracking.last_health_at,
      samplingMode: tracking.sampling_mode,
      lastSeenAt: tracking.updated_at ?? presence.lastSeenAt,
      isStale: presence.isStale || trackingStopped,
    };
  });
}

/** Confirmed geofence arrivals/departures for a circle, newest first. */
export async function getPlaceEvents(circleId: string, limit = 50): Promise<PlaceEvent[]> {
  const { data, error } = await supabase
    .from("place_events")
    .select("id,user_id,place_id,place_name,event_type,created_at")
    .eq("circle_id", circleId)
    .order("created_at", { ascending: false })
    .limit(limit);
  throwIfError(error);
  return (data ?? []).map((row: any) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    placeId: String(row.place_id),
    placeName: String(row.place_name ?? "a place"),
    eventType: row.event_type === "left" ? "left" : "arrived",
    createdAt: String(row.created_at),
  }));
}

function mapActivityRow(row: any): CircleActivityItem {
  const kind =
    row?.event_kind === "sos"
      ? "sos"
      : row?.event_kind === "left"
        ? "left"
        : "arrived";
  const lat = optionalFiniteNumber(row?.lat);
  const lng = optionalFiniteNumber(row?.lng);
  return {
    eventKey: String(row?.event_key ?? ""),
    eventKind: kind,
    userId: String(row?.user_id ?? ""),
    actorName:
      typeof row?.actor_name === "string" && row.actor_name.trim()
        ? row.actor_name
        : "Someone",
    actorAvatarUrl:
      typeof row?.actor_avatar_url === "string" ? row.actor_avatar_url : null,
    placeId: typeof row?.place_id === "string" ? row.place_id : null,
    placeName:
      typeof row?.place_name === "string" && row.place_name.trim()
        ? row.place_name
        : null,
    occurredAt: String(row?.occurred_at ?? ""),
    resolvedAt: typeof row?.resolved_at === "string" ? row.resolved_at : null,
    resolvedByName:
      typeof row?.resolved_by_name === "string" ? row.resolved_by_name : null,
    lat: lat != null && lat >= -90 && lat <= 90 ? lat : null,
    lng: lng != null && lng >= -180 && lng <= 180 ? lng : null,
    sourceEventId: String(row?.source_event_id ?? ""),
  };
}

export type CircleActivityOptions = {
  circleId: string;
  /** When provided, returns only activity tied to that saved place. */
  placeId?: string | null;
  limit?: number;
  beforeCreatedAt?: string | null;
  beforeKey?: string | null;
};

/**
 * Unified, newest-first activity feed for a circle or one saved place
 * (migration 0021): place arrivals/departures and SOS alerts.
 */
export async function getCircleActivity(
  options: CircleActivityOptions,
): Promise<CircleActivityItem[]> {
  const { data, error } = await supabase.rpc("get_circle_activity", {
    p_circle_id: options.circleId,
    p_place_id: options.placeId ?? null,
    p_limit: options.limit ?? 50,
    p_before_created_at: options.beforeCreatedAt ?? null,
    p_before_key: options.beforeKey ?? null,
  });
  throwIfError(error);
  return (Array.isArray(data) ? data : []).map(mapActivityRow);
}

export async function getUserPresence(userId: string, hours = 48): Promise<MemberPresence> {
  void hours;
  const circleId = await findSharedCircleId(userId).catch(() => null);
  const [presence] = await buildPresences([userId], circleId);
  return presence;
}

export async function getCirclePresence(circleId: string, hours = 48): Promise<MemberPresence[]> {
  void hours;
  const { data: memberships, error } = await supabase
    .from("circle_members")
    .select("user_id")
    .eq("circle_id", circleId);
  throwIfError(error);
  const userIds = (memberships ?? []).map((m: any) => m.user_id as string);
  return buildPresences(userIds, circleId);
}

export type ActiveSos = {
  id: string;
  userId: string;
  displayName: string | null;
  lat: number;
  lng: number;
  createdAt: string;
};

function mapActiveSos(row: any): ActiveSos {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    displayName: typeof row.display_name === "string" ? row.display_name : null,
    lat: Number(row.lat),
    lng: Number(row.lng),
    createdAt: String(row.created_at),
  };
}

export async function sendSOS(circleId: string, lat: number, lng: number) {
  await requireUserId();
  // Server-side RPC validates circle membership and broadcasts on the private
  // circle SOS channel (migration 0009); clients cannot spoof broadcasts.
  const { data, error } = await supabase.rpc("send_sos", {
    p_circle_id: circleId,
    p_lat: lat,
    p_lng: lng,
  });
  throwIfError(error);
  const eventId =
    data && typeof data === "object" && typeof (data as any).eventId === "string"
      ? ((data as any).eventId as string)
      : null;
  if (!eventId) {
    throw new Error("SOS event was not created. Please try again.");
  }
  return { status: "ok" as const, eventId };
}

/**
 * Cancels an SOS event for the whole circle. Any member of the circle (the
 * sender or a receiver) may cancel; the server clears any ringing alarms via
 * Realtime and a data-only FCM cancel message.
 */
export async function cancelSOS(eventId: string) {
  await requireUserId();
  const { error } = await supabase.rpc("cancel_sos", {
    p_event_id: eventId,
  });
  throwIfError(error);
  return { status: "ok" as const };
}

/** Latest uncancelled SOS events in a circle from the last 24 hours. */
export async function getActiveSosForCircle(circleId: string): Promise<ActiveSos[]> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("sos_events")
    .select("id,user_id,display_name,lat,lng,created_at")
    .eq("circle_id", circleId)
    .is("cancelled_at", null)
    .gte("created_at", cutoff)
    .order("created_at", { ascending: false })
    .limit(10);
  throwIfError(error);
  return (data ?? []).map(mapActiveSos);
}

export type SosEventDetail = {
  id: string;
  userId: string;
  circleId: string;
  displayName: string | null;
  lat: number;
  lng: number;
  placeId: string | null;
  createdAt: string;
  cancelledAt: string | null;
};

/**
 * Fetches a single SOS event (active or cancelled) so notification map focus
 * can confirm live vs resolved status and recover trigger coordinates for
 * `sos_cancel` alerts. RLS restricts visibility to members of the same circle.
 */
export async function getSosEventById(eventId: string): Promise<SosEventDetail | null> {
  const { data, error } = await supabase
    .from("sos_events")
    .select("id,user_id,circle_id,display_name,lat,lng,place_id,created_at,cancelled_at")
    .eq("id", eventId)
    .maybeSingle();
  throwIfError(error);
  if (!data) return null;
  const lat = Number(data.lat);
  const lng = Number(data.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    id: String(data.id),
    userId: String(data.user_id),
    circleId: String(data.circle_id),
    displayName: typeof data.display_name === "string" ? data.display_name : null,
    lat,
    lng,
    placeId: typeof data.place_id === "string" ? data.place_id : null,
    createdAt: String(data.created_at),
    cancelledAt: typeof data.cancelled_at === "string" ? data.cancelled_at : null,
  };
}
