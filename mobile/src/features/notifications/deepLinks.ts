import type { PendingMapFocus } from "./types";

function cleanParam(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseCoordinate(
  value: string | null,
  min: number,
  max: number,
): number | null {
  if (value == null || value.trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

/**
 * Parses a SafeCordon map deep link into a pending map focus.
 *
 * Supports both `safecordon://map?...` (host = map) and
 * `safecordon:///map?...` (path = map), with camelCase or snake_case params.
 * Returns null for unrelated links or a bare map link with no focus target.
 */
export function parseMapFocusUrl(
  url: string | null | undefined,
): PendingMapFocus | null {
  if (!url) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol.toLowerCase() !== "safecordon:") return null;

  const host = parsed.hostname.toLowerCase();
  const firstPathSegment = parsed.pathname
    .replace(/^\/+/, "")
    .split("/")[0]
    ?.toLowerCase();
  const route = host || firstPathSegment;
  if (route !== "map") return null;

  const params = parsed.searchParams;
  const circleId = cleanParam(params.get("circleId") ?? params.get("circle_id"));
  const userId = cleanParam(params.get("userId") ?? params.get("user_id"));
  const eventId = cleanParam(params.get("eventId") ?? params.get("event_id"));
  const kind = cleanParam(params.get("kind") ?? params.get("focus"));
  const placeId = cleanParam(params.get("placeId") ?? params.get("place_id"));
  const placeName = cleanParam(params.get("placeName") ?? params.get("place_name"));
  const rawEventType = cleanParam(
    params.get("eventType") ?? params.get("event_type"),
  )?.toLowerCase();
  const eventType =
    rawEventType === "arrived" || rawEventType === "left" ? rawEventType : null;
  const rawBattery = params.get("batteryLevel") ?? params.get("battery_level");
  const parsedBattery =
    rawBattery != null && rawBattery.trim() !== "" ? Number(rawBattery) : NaN;
  const batteryLevel =
    Number.isFinite(parsedBattery) && parsedBattery >= 0 && parsedBattery <= 100
      ? Math.round(parsedBattery)
      : null;
  const lat = parseCoordinate(params.get("lat"), -90, 90);
  const lng = parseCoordinate(params.get("lng"), -180, 180);

  if (!circleId && !userId && !eventId && !placeId && lat == null && lng == null) {
    return null;
  }

  return {
    circleId,
    userId,
    lat,
    lng,
    eventId,
    kind: kind ? kind.toLowerCase() : null,
    ...(placeId ? { placeId } : {}),
    ...(placeName ? { placeName } : {}),
    ...(eventType ? { eventType } : {}),
    ...(batteryLevel !== null ? { batteryLevel } : {}),
  };
}
