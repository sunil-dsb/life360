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
