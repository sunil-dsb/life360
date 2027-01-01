/**
 * Geo helpers for member bubbles: location-circle polygons, distance checks,
 * and human-readable "Here for" durations.
 */

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * Haversine distance between two points in meters.
 */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(a));
}

/**
 * Returns a GeoJSON Polygon (ring of [lng, lat]) approximating a circle of
 * `radiusMeters` around `center`.
 */
export function circlePolygon(
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  points = 64,
): GeoJSON.Polygon {
  const ring: [number, number][] = [];
  const d = radiusMeters / EARTH_RADIUS_METERS;
  const lat1 = ((centerLat * Math.PI) / 180);
  const lng1 = ((centerLng * Math.PI) / 180);

  for (let i = 0; i <= points; i += 1) {
    const brng = (i * 2 * Math.PI) / points;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(d) +
        Math.cos(lat1) * Math.sin(d) * Math.cos(brng),
    );
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
      );
    ring.push([(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }

  return { type: "Polygon", coordinates: [ring] };
}

/**
 * Human-readable "Here for" duration from a number of minutes.
 *   45      -> "45 min"
 *   130     -> "2 d, 3 hrs"
 *   1440+   -> "24h+"
 */
export function formatHereFor(minutes: number): string {
  if (minutes < 1) return "now";
  if (minutes < 60) return `${Math.round(minutes)} min`;

  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);

  if (days >= 1) {
    return hours > 0 ? `${days} d, ${hours} hrs` : `${days} d`;
  }
  return `${hours} hrs`;
}

/**
 * Duration formatted like the reference app: "7 hrs, 51 mins".
 * Always shows hours + minutes once an hour has passed.
 */
export function formatDuration(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 1) return "now";
  if (m < 60) return `${m} min${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  const hours = `${h} hr${h === 1 ? "" : "s"}`;
  if (rem === 0) return hours;
  return `${hours}, ${rem} min${rem === 1 ? "" : "s"}`;
}

/**
 * Human-readable status label for a member's presence.
 */
export function statusLabel(status: string): string {
  switch (status) {
    case "at_place": return "At place";
    case "moving": return "On the move";
    case "idle": return "Idle";
    case "stopped_updating": return "Stopped updating";
    case "offline": return "Offline";
    default: return ",";
  }
}

/**
 * Time-of-day "Since X" label from an ISO timestamp, e.g. "Since 9:30 AM".
 */
export function sinceLabel(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/**
 * Place "kind" derived from a place name, used to pick the callout icon.
 */
export function placeKindFromName(name: string): string {
  const n = name.toLowerCase();
  if (/(home|house|residence|flat|apartment)/.test(n)) return "home";
  if (/(office|work|job|workplace)/.test(n)) return "work";
  if (/(school|college|university|academy|tuition)/.test(n)) return "school";
  if (/(gym|fitness|health|yoga)/.test(n)) return "fitness";
  if (/(mall|market|shop|store|supermarket)/.test(n)) return "shop";
  return "place";
}

/**
 * Icon name (Ionicons) for a place kind.
 */
export function iconForKind(kind: string): string {
  switch (kind) {
    case "home": return "home";
    case "work": return "briefcase";
    case "school": return "school";
    case "fitness": return "fitness";
    case "shop": return "cart";
    default: return "location";
  }
}

/**
 * How many minutes back a point is "here" - within `radiusMeters` of the
 * member's current position counts as still present.
 */
export function isWithinRadius(
  lat: number,
  lng: number,
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
): boolean {
  return haversineMeters(lat, lng, centerLat, centerLng) <= radiusMeters;
}
