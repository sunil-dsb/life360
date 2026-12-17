import { requireUserId, supabase, throwIfError } from "@/lib/supabase";
import { haversineMeters, iconForKind, placeKindFromName } from "@/features/locations/utils/geo";
import type { HistoryPoint, LiveLocationRow, LocationPoint, MemberPresence, Place } from "../types";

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
};

function toHistoryPoint(row: any): HistoryPoint {
  return {
    id: Number(row.id),
    userId: row.user_id,
    lat: Number(row.lat),
    lng: Number(row.lng),
    batteryLevel: row.battery_level ?? null,
    recordedAt: row.recorded_at,
  };
}

export async function sendLocationsBatch(points: LocationPoint[]) {
  const userId = await requireUserId();
  if (!points || points.length === 0) return { pointsInserted: 0 };

  const ordered = [...points].sort(
    (a, b) => new Date(a.recordedAt ?? 0).getTime() - new Date(b.recordedAt ?? 0).getTime()
  );
  const latest = ordered[ordered.length - 1];

  const livePayload: LiveLocationRow = {
    user_id: userId,
    lat: latest.lat,
    lng: latest.lng,
    battery_level: latest.batteryLevel ?? null,
    is_charging: latest.isCharging ?? false,
    accuracy_meters: latest.accuracy ?? null,
    speed_mps: latest.speed ?? null,
    recorded_at: latest.recordedAt ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { error: liveError } = await supabase
    .from("live_locations")
    .upsert(livePayload, { onConflict: "user_id" });
  throwIfError(liveError);

  const historyRows = ordered.map((p) => ({
    user_id: userId,
    lat: p.lat,
    lng: p.lng,
    battery_level: p.batteryLevel ?? null,
    recorded_at: p.recordedAt ?? new Date().toISOString(),
  }));

  const { error: historyError } = await supabase.from("location_history").insert(historyRows);
  throwIfError(historyError);

  return { pointsInserted: ordered.length };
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

function computePresence(args: {
  userId: string;
  live: LiveLocationRow | null;
  history: HistoryPoint[];
  places: DbPlace[];
}): MemberPresence {
  const { userId, live, history, places } = args;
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

  let speedMps = 0;
  if (live?.speed_mps != null && Number.isFinite(Number(live.speed_mps)) && Number(live.speed_mps) >= 0) {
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
    speedMps: Math.round(speedMps * 10) / 10,
    batteryLevel: live?.battery_level ?? latestHistory?.batteryLevel ?? null,
    isCharging: live?.is_charging ?? false,
    lastSeenAt: lastSeenRaw,
    isStale,
  };
}

async function buildPresences(userIds: string[], circleId?: string | null): Promise<MemberPresence[]> {
  if (userIds.length === 0) return [];

  const since48 = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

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

  const [{ data: liveRows }, { data: historyRows }, { data: placeRows }] = await Promise.all([
    supabase.from("live_locations").select("*").in("user_id", userIds),
    supabase
      .from("location_history")
      .select("*")
      .in("user_id", userIds)
      .gte("recorded_at", since48)
      .order("recorded_at", { ascending: true }),
    placeCircleIds.length
      ? supabase.from("places").select("*").in("circle_id", placeCircleIds)
      : Promise.resolve({ data: [] as any[] }),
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

  return userIds.map((userId) =>
    computePresence({
      userId,
      live: liveByUserId.get(userId) ?? null,
      history: historyByUserId.get(userId) ?? [],
      places,
    })
  );
}

export async function getUserPresence(userId: string, hours = 48): Promise<MemberPresence> {
  void hours;
  const [presence] = await buildPresences([userId]);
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

export async function sendSOS(circleId: string, lat: number, lng: number) {
  const userId = await requireUserId();
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle();

  const channel = supabase.channel(`circle:${circleId}`);
  const subscribed = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve(true);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        clearTimeout(timer);
        resolve(false);
      }
    });
  });

  if (!subscribed) {
    await supabase.removeChannel(channel).catch(() => undefined);
    throw new Error("SOS realtime unavailable. Try again.");
  }

  const result = await channel.send({
    type: "broadcast",
    event: "sos",
    payload: {
      userId,
      displayName: (profile as any)?.display_name ?? null,
      circleId,
      lat,
      lng,
    },
  });
  await supabase.removeChannel(channel).catch(() => undefined);

  if (result !== "ok") {
    throw new Error("SOS failed to send. Please try again.");
  }

  return { status: "ok" as const };
}
