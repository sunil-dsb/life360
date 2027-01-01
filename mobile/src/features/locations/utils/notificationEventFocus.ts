import type { PendingMapFocus } from "@/features/notifications/types";
import { haversineMeters } from "./geo";

/**
 * Unique map colors reserved exclusively for notification event focus mode.
 * Deliberately distinct from existing pin colors:
 * - Member live / place pins: Purple (#7C3AED)
 * - History pins: Gold (#E29A1C), Coral (#DD523C), Indigo (#5146D2), Slate (#3A4155)
 * - Standard status dots: Emerald (#10B981), Red (#EF4444)
 */
export const EVENT_FOCUS_COLORS = {
  sosActive: {
    color: "#DC2626",
    dark: "#991B1B",
    softBg: "#FEE2E2",
    halo: "rgba(220, 38, 38, 0.28)",
  },
  sosChecking: {
    color: "#475569",
    dark: "#334155",
    softBg: "#F1F5F9",
    halo: "rgba(71, 85, 105, 0.20)",
  },
  sosPast: {
    color: "#64748B",
    dark: "#334155",
    softBg: "#F1F5F9",
    halo: "rgba(100, 116, 139, 0.22)",
  },
  sosResolved: {
    color: "#0D9488",
    dark: "#115E59",
    softBg: "#CCFBF1",
    halo: "rgba(13, 148, 136, 0.24)",
  },
  placeArrived: {
    color: "#65A30D",
    dark: "#3F6212",
    softBg: "#ECFCCB",
    halo: "rgba(101, 163, 13, 0.24)",
  },
  placeLeft: {
    color: "#0284C7",
    dark: "#075985",
    softBg: "#E0F2FE",
    halo: "rgba(2, 132, 199, 0.24)",
  },
  lowBattery: {
    color: "#F97316",
    dark: "#9A3412",
    softBg: "#FFEDD5",
    halo: "rgba(249, 115, 22, 0.24)",
  },
} as const;

export type EventFocusVariant = keyof typeof EVENT_FOCUS_COLORS;

export interface EventFocusTheme {
  variant: EventFocusVariant;
  color: string;
  dark: string;
  softBg: string;
  halo: string;
  icon:
    | "warning"
    | "alert-circle-outline"
    | "time-outline"
    | "shield-checkmark"
    | "enter-outline"
    | "exit-outline"
    | "battery-dead-outline";
  badgeLabel: string;
  isPulsing: boolean;
  isPlaceEvent: boolean;
  pinLabel: string | null;
}

export const EVENT_TRAIL_MIN_METERS = 50;
export const EVENT_MIDPOINT_PILL_MIN_METERS = 250;
export const EVENT_FIT_BOTH_MAX_METERS = 15_000;

export function extractFocusCoords(
  lat: number | null | undefined,
  lng: number | null | undefined,
): { lat: number; lng: number } | null {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  return { lat, lng };
}

export function hasValidFocusCoords(
  lat: number | null | undefined,
  lng: number | null | undefined,
): boolean {
  return extractFocusCoords(lat, lng) !== null;
}

/**
 * Returns true when a PendingMapFocus should open the rich Notification Event
 * Focus mode rather than the plain live member sheet.
 */
export function isNotificationEventFocus(focus: PendingMapFocus | null | undefined): boolean {
  if (!focus) return false;
  if (focus.fromInbox) return true;
  const kind = focus.kind?.toLowerCase();
  if (
    kind === "sos" ||
    kind === "sos_cancel" ||
    kind === "place_event" ||
    kind === "low_battery"
  ) {
    return true;
  }
  return Boolean(focus.placeId || focus.eventType || focus.batteryLevel != null);
}

export function resolveEventFocusTheme(
  focus: PendingMapFocus,
  isSosActive: boolean | null,
): EventFocusTheme {
  const kind = focus.kind?.toLowerCase() ?? "";

  if (kind === "sos") {
    if (isSosActive === false) {
      return {
        variant: "sosPast",
        ...EVENT_FOCUS_COLORS.sosPast,
        icon: "alert-circle-outline",
        badgeLabel: "Past SOS",
        isPulsing: false,
        isPlaceEvent: false,
        pinLabel: null,
      };
    }
    if (isSosActive === null) {
      return {
        variant: "sosChecking",
        ...EVENT_FOCUS_COLORS.sosChecking,
        icon: "time-outline",
        badgeLabel: "Checking status",
        isPulsing: false,
        isPlaceEvent: false,
        pinLabel: null,
      };
    }
    return {
      variant: "sosActive",
      ...EVENT_FOCUS_COLORS.sosActive,
      icon: "warning",
      badgeLabel: "Active SOS",
      isPulsing: true,
      isPlaceEvent: false,
      pinLabel: "SOS",
    };
  }

  if (kind === "sos_cancel") {
    return {
      variant: "sosResolved",
      ...EVENT_FOCUS_COLORS.sosResolved,
      icon: "shield-checkmark",
      badgeLabel: "Resolved",
      isPulsing: false,
      isPlaceEvent: false,
      pinLabel: null,
    };
  }

  if (kind === "place_event") {
    const isLeft = focus.eventType === "left";
    if (isLeft) {
      return {
        variant: "placeLeft",
        ...EVENT_FOCUS_COLORS.placeLeft,
        icon: "exit-outline",
        badgeLabel: "Left place",
        isPulsing: false,
        isPlaceEvent: true,
        pinLabel: null,
      };
    }
    return {
      variant: "placeArrived",
      ...EVENT_FOCUS_COLORS.placeArrived,
      icon: "enter-outline",
      badgeLabel: "Arrived",
      isPulsing: false,
      isPlaceEvent: true,
      pinLabel: null,
    };
  }

  const batteryLabel =
    focus.batteryLevel != null && Number.isFinite(focus.batteryLevel)
      ? `${Math.max(0, Math.min(100, Math.round(focus.batteryLevel)))}%`
      : "Low";
  return {
    variant: "lowBattery",
    ...EVENT_FOCUS_COLORS.lowBattery,
    icon: "battery-dead-outline",
    badgeLabel: batteryLabel === "Low" ? "Low battery" : `${batteryLabel} battery`,
    isPulsing: false,
    isPlaceEvent: false,
    pinLabel: batteryLabel,
  };
}

export function formatEventDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return "";
  if (meters < 1000) return `${Math.round(meters / 10) * 10 || Math.round(meters)} m`;
  if (meters < 10_000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters / 1000)} km`;
}

export function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatEventTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = formatClockTime(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (diffDays === 0) return time;
  if (diffDays === 1) return `Yesterday ${time}`;
  const day = date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return `${day} · ${time}`;
}

export function shouldDrawEventTrail(
  eventLat: number | null | undefined,
  eventLng: number | null | undefined,
  liveLat: number | null | undefined,
  liveLng: number | null | undefined,
): boolean {
  const from = extractFocusCoords(eventLat, eventLng);
  const to = extractFocusCoords(liveLat, liveLng);
  if (!from || !to) {
    return false;
  }
  return haversineMeters(from.lat, from.lng, to.lat, to.lng) >= EVENT_TRAIL_MIN_METERS;
}

export interface EventTrailData {
  line: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  midpoint: [number, number];
  distanceMeters: number;
  distanceLabel: string;
}

export function buildEventTrailGeoJson(
  eventLat: number,
  eventLng: number,
  liveLat: number,
  liveLng: number,
): EventTrailData | null {
  if (!shouldDrawEventTrail(eventLat, eventLng, liveLat, liveLng)) return null;
  const distanceMeters = haversineMeters(eventLat, eventLng, liveLat, liveLng);
  return {
    line: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [eventLng, eventLat],
              [liveLng, liveLat],
            ],
          },
        },
      ],
    },
    midpoint: [(eventLng + liveLng) / 2, (eventLat + liveLat) / 2],
    distanceMeters,
    distanceLabel: `Moved ${formatEventDistance(distanceMeters)}`,
  };
}

export function computePairBounds(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): [number, number, number, number] {
  const minLat = Math.min(lat1, lat2);
  const maxLat = Math.max(lat1, lat2);
  const minLng = Math.min(lng1, lng2);
  const maxLng = Math.max(lng1, lng2);
  const latPad = Math.max((maxLat - minLat) * 0.25, 0.0012);
  const lngPad = Math.max((maxLng - minLng) * 0.25, 0.0012);
  return [minLng - lngPad, minLat - latPad, maxLng + lngPad, maxLat + latPad];
}

export function computeCircleBounds(
  lat: number,
  lng: number,
  radiusMeters: number,
): [number, number, number, number] {
  const paddedRadius = Math.max(radiusMeters * 1.45, 160);
  const latDelta = paddedRadius / 111_320;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const lngDelta = paddedRadius / (111_320 * cosLat);
  return [lng - lngDelta, lat - latDelta, lng + lngDelta, lat + latDelta];
}

export interface LiveDeltaInput {
  focus: PendingMapFocus;
  isSosActive: boolean | null;
  sosCancelledAt?: string | null;
  liveBatteryLevel?: number | null;
  liveIsCharging?: boolean | null;
  liveBatteryPaused?: boolean;
  liveLat?: number | null;
  liveLng?: number | null;
  movedDistanceMeters?: number | null;
  place?: { id: string; name: string; lat: number; lng: number; radiusMeters: number } | null;
}

/** Builds a concise "then vs now" line for the bottom Event Card. */
export function buildEventFocusDeltaText(input: LiveDeltaInput): string | null {
  const {
    focus,
    isSosActive,
    sosCancelledAt,
    liveBatteryLevel,
    liveIsCharging,
    liveBatteryPaused,
    liveLat,
    liveLng,
    movedDistanceMeters,
    place,
  } = input;
  const kind = focus.kind?.toLowerCase() ?? "";
  const time = formatClockTime(focus.createdAt);
  const movedSuffix =
    movedDistanceMeters != null &&
    movedDistanceMeters >= EVENT_TRAIL_MIN_METERS &&
    movedDistanceMeters < EVENT_MIDPOINT_PILL_MIN_METERS
      ? ` · Moved ${formatEventDistance(movedDistanceMeters)}`
      : "";

  if (kind === "low_battery") {
    const triggerText =
      focus.batteryLevel != null
        ? `${Math.round(focus.batteryLevel)}%${time ? ` at ${time}` : ""}`
        : time
          ? `Below 15% at ${time}`
          : "Below 15%";
    if (liveBatteryPaused) {
      return `${triggerText} · Live battery paused${movedSuffix}`;
    }
    if (liveBatteryLevel != null && Number.isFinite(liveBatteryLevel)) {
      const nowPct = Math.round(liveBatteryLevel);
      const charging = liveIsCharging ? " (charging)" : "";
      if (nowPct < 15 && !liveIsCharging) {
        return `${triggerText} · Still low (${nowPct}%)${movedSuffix}`;
      }
      return `${triggerText} · Now ${nowPct}%${charging}${movedSuffix}`;
    }
    return `${triggerText}${movedSuffix}`;
  }

  if (kind === "place_event") {
    const verb = focus.eventType === "left" ? "Left" : "Arrived";
    const placeName = place?.name ?? focus.placeName ?? "place";
    const base = time ? `${verb} ${time}` : verb;
    if (place && extractFocusCoords(liveLat, liveLng)) {
      const live = extractFocusCoords(liveLat, liveLng)!;
      const dist = haversineMeters(live.lat, live.lng, place.lat, place.lng);
      const insideNow = dist <= place.radiusMeters;
      const awayText = formatEventDistance(dist);
      if (focus.eventType === "left") {
        return insideNow
          ? `${base} · Back at ${placeName}`
          : `${base} · ${awayText ? `${awayText} away` : `Away from ${placeName}`}`;
      }
      return insideNow
        ? `${base} · Still here`
        : `${base} · Left area${awayText ? ` (${awayText} away)` : " since alert"}`;
    }
    return base;
  }

  if (kind === "sos") {
    if (isSosActive === false) {
      const resolvedTime = formatClockTime(sosCancelledAt);
      const base = resolvedTime ? `Resolved at ${resolvedTime}` : "Past SOS alert (resolved)";
      return `${base}${movedSuffix}`;
    }
    if (isSosActive === null) {
      return time ? `Triggered at ${time} · Checking status` : "Checking SOS status";
    }
    const activeBase = time ? `Triggered at ${time} · Active now` : "Active SOS alert";
    return `${activeBase}${movedSuffix}`;
  }

  if (kind === "sos_cancel") {
    const resolvedTime = formatClockTime(sosCancelledAt ?? focus.createdAt);
    const base = resolvedTime ? `SOS resolved at ${resolvedTime}` : "SOS resolved";
    return `${base}${movedSuffix}`;
  }

  return time || null;
}

export function resolveEventBody(
  focus: PendingMapFocus,
  isSosActive: boolean | null,
): string | null {
  if (focus.kind?.toLowerCase() === "sos" && isSosActive === false) {
    return "This SOS alert has already been resolved.";
  }
  return focus.body ?? null;
}

export function fallbackEventTitle(focus: PendingMapFocus, isSosActive: boolean | null): string {
  if (focus.title?.trim()) {
    if (focus.kind?.toLowerCase() === "sos" && isSosActive === false) {
      return `Past ${focus.title.trim()}`;
    }
    return focus.title.trim();
  }
  const actor = focus.actorName?.trim() || "Member";
  const kind = focus.kind?.toLowerCase();
  if (kind === "sos") {
    return isSosActive === false ? `Past SOS from ${actor}` : `SOS from ${actor}`;
  }
  if (kind === "sos_cancel") return "SOS cancelled";
  if (kind === "place_event") return "Place alert";
  if (kind === "low_battery") return "Low battery alert";
  return "Alert";
}
