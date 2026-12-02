import {
  db,
  devices,
  circleMembers,
  places,
  locationHistory,
} from "./db/client";
import { eq, and, desc, asc, sql } from "drizzle-orm";

const EARTH_RADIUS_METERS = 6_371_000;

/** Seconds of no new point before a member is considered offline. */
const OFFLINE_SECS = 10 * 60;
/** Max gap (minutes) between consecutive points while counting a continuous stay. */
const STAY_GAP_MINS = 45;
/** Speed (m/s) above which a member is classed as moving. */
const MOVING_SPEED_MPS = 1.5;
/** Radius (m) used for stay detection when no place matches. */
const DEFAULT_STAY_RADIUS_M = 120;

/**
 * Haversine distance between two points in meters.
 */
function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

/** Derive a place "kind" from its name so the callout can show the right icon. */
function placeKindFromName(name: string): string {
  const n = name.toLowerCase();
  if (/(home|house|residence|flat|apartment)/.test(n)) return "home";
  if (/(office|work|job|workplace)/.test(n)) return "work";
  if (/(school|college|university|academy|tuition)/.test(n)) return "school";
  if (/(gym|fitness|health|yoga)/.test(n)) return "fitness";
  if (/(mall|market|shop|store|supermarket)/.test(n)) return "shop";
  return "place";
}

function iconForKind(kind: string): string {
  switch (kind) {
    case "home": return "home";
    case "work": return "briefcase";
    case "school": return "school";
    case "fitness": return "fitness";
    case "shop": return "cart";
    default: return "location";
  }
}

type HistoryRow = {
  lat: number;
  lng: number;
  recordedAt: Date | string;
  batteryLevel: number | null;
};

type PlaceRow = {
  placeId: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
};

/**
 * Compute a member's current presence: place match, stay duration ("Here for"),
 * moving/idle/offline status, battery, and last-seen time.
 *
 * The stay duration walks backward from the newest point, counting consecutive
 * points that remain inside the matched place radius (or a default radius when
 * no place matches), stopping on a gap longer than STAY_GAP_MINS or on leaving
 * the radius. This produces a real "7 hrs, 51 mins" instead of a point-count
 * heuristic.
 */
export async function getDevicePresence(deviceId: string, hours = 48) {
  const now = new Date();
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);

  // 1. Newest point within the window.
  const [latest] = await db
    .select()
    .from(locationHistory)
    .where(
      and(
        eq(locationHistory.deviceId, deviceId),
        sql`${locationHistory.recordedAt} >= ${since}`
      )
    )
    .orderBy(desc(locationHistory.recordedAt))
    .limit(1);

  // 2. All saved places in this device's circles.
  const userPlaces = await db
    .select({
      placeId: places.id,
      circleId: places.circleId,
      name: places.name,
      lat: places.lat,
      lng: places.lng,
      radiusMeters: places.radiusMeters,
    })
    .from(places)
    .innerJoin(circleMembers, eq(circleMembers.circleId, places.circleId))
    .where(eq(circleMembers.deviceId, deviceId));

  // 3. Recent history for stay + speed computation (oldest first).
  const history = await db
    .select()
    .from(locationHistory)
    .where(
      and(
        eq(locationHistory.deviceId, deviceId),
        sql`${locationHistory.recordedAt} >= ${since}`
      )
    )
    .orderBy(asc(locationHistory.recordedAt));

  const lastSeenAtRaw = latest?.recordedAt ?? null;
  const lastSeenAt = lastSeenAtRaw ? new Date(lastSeenAtRaw) : null;
  const isStale =
    !lastSeenAt || Date.now() - lastSeenAt.getTime() > OFFLINE_SECS * 1000;

  const latestLat = latest ? Number(latest.lat) : NaN;
  const latestLng = latest ? Number(latest.lng) : NaN;

  // 4. Match the nearest saved place within its radius.
  let matchedPlace: PlaceRow | null = null;
  let distanceMeters = Infinity;
  if (latest && Number.isFinite(latestLat) && Number.isFinite(latestLng)) {
    for (const p of userPlaces as unknown as PlaceRow[]) {
      const plat = Number(p.lat);
      const plng = Number(p.lng);
      if (!Number.isFinite(plat) || !Number.isFinite(plng)) continue;
      const d = haversineMeters(latestLat, latestLng, plat, plng);
      const rad = Number(p.radiusMeters) || DEFAULT_STAY_RADIUS_M;
      if (d <= rad && d < distanceMeters) {
        matchedPlace = p;
        distanceMeters = d;
      }
    }
  }

  // 5. Stay detection: walk backward from the newest point.
  let stayMinutes = 0;
  let sinceWhen: Date | null = null;
  if (latest && !isStale && Number.isFinite(latestLat) && Number.isFinite(latestLng)) {
    const radius = matchedPlace
      ? Number(matchedPlace.radiusMeters) || DEFAULT_STAY_RADIUS_M
      : DEFAULT_STAY_RADIUS_M;
    const centerLat = matchedPlace ? Number(matchedPlace.lat) : latestLat;
    const centerLng = matchedPlace ? Number(matchedPlace.lng) : latestLng;
    const insideCurrent =
      matchedPlace
        ? distanceMeters <= radius
        : haversineMeters(latestLat, latestLng, centerLat, centerLng) <= radius;

    if (insideCurrent) {
      sinceWhen = new Date(lastSeenAtRaw!);
      let lastPoint: HistoryRow = latest as unknown as HistoryRow;
      const pts = history as unknown as HistoryRow[];
      // Walk backward through older points.
      for (let i = pts.length - 2; i >= 0; i -= 1) {
        const p = pts[i];
        const pLat = Number(p.lat);
        const pLng = Number(p.lng);
        if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) break;
        const d = haversineMeters(pLat, pLng, centerLat, centerLng);
        const gapMins =
          (new Date(lastPoint.recordedAt).getTime() - new Date(p.recordedAt).getTime()) /
          60000;
        if (d > radius || gapMins > STAY_GAP_MINS) break;
        sinceWhen = new Date(p.recordedAt);
        lastPoint = p;
      }
      stayMinutes = Math.max(0, Math.round((now.getTime() - sinceWhen.getTime()) / 60000));
    }
  }

  // 6. Speed from the two most recent points.
  let speedMps = 0;
  const pts = history as unknown as HistoryRow[];
  if (pts.length >= 2) {
    const a = pts[pts.length - 1];
    const b = pts[pts.length - 2];
    const aLat = Number(a.lat);
    const aLng = Number(a.lng);
    const bLat = Number(b.lat);
    const bLng = Number(b.lng);
    const dt = (new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()) / 1000;
    if (
      Number.isFinite(aLat) &&
      Number.isFinite(aLng) &&
      Number.isFinite(bLat) &&
      Number.isFinite(bLng) &&
      dt > 0 &&
      dt < 3600
    ) {
      const dist = haversineMeters(aLat, aLng, bLat, bLng);
      speedMps = dist / dt;
    }
  }

  // 7. Status classification.
  let status: "at_place" | "moving" | "idle" | "offline";
  if (isStale) {
    status = "offline";
  } else if (speedMps > MOVING_SPEED_MPS) {
    status = "moving";
  } else if (matchedPlace) {
    status = "at_place";
  } else {
    status = "idle";
  }

  const kind = matchedPlace ? placeKindFromName(matchedPlace.name) : "place";
  const icon = iconForKind(kind);

  return {
    deviceId,
    status,
    place: matchedPlace
      ? {
          id: matchedPlace.placeId,
          name: matchedPlace.name,
          kind,
          icon,
          lat: Number(matchedPlace.lat),
          lng: Number(matchedPlace.lng),
          radiusMeters: Number(matchedPlace.radiusMeters) || DEFAULT_STAY_RADIUS_M,
          distanceMeters: Number.isFinite(distanceMeters) ? Math.round(distanceMeters) : null,
        }
      : null,
    since: sinceWhen?.toISOString() ?? null,
    durationMinutes: stayMinutes,
    speedMps: Math.round(speedMps * 10) / 10,
    batteryLevel: latest?.batteryLevel ?? null,
    isCharging: (latest as { isCharging?: boolean } | undefined)?.isCharging ?? false,
    lastSeenAt: lastSeenAt?.toISOString() ?? null,
    isStale,
  };
}
