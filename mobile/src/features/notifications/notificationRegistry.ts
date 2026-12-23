import type Ionicons from "@expo/vector-icons/Ionicons";

import { GLASS_GREEN, GLASS_PURPLE, GLASS_RED } from "@/shared/theme/glass";
import type {
  NotificationDayGroup,
  NotificationFilter,
  PendingMapFocus,
  UserNotificationDto,
} from "./types";

export interface NotificationVisual {
  icon: keyof typeof Ionicons.glyphMap;
  accentColor: string;
  softBg: string;
  badgeLabel: string;
}

type KindResolver =
  | NotificationVisual
  | ((item: UserNotificationDto) => NotificationVisual);

export const NOTIFICATION_FILTERS: readonly {
  id: NotificationFilter;
  label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "sos", label: "SOS" },
  { id: "places", label: "Places" },
  { id: "battery", label: "Battery" },
];

const DEFAULT_VISUAL: NotificationVisual = {
  icon: "notifications-outline",
  accentColor: GLASS_PURPLE,
  softBg: "#F3EEFF",
  badgeLabel: "Alert",
};

const REGISTRY = new Map<string, KindResolver>([
  [
    "sos",
    {
      icon: "alert-circle",
      accentColor: GLASS_RED,
      softBg: "#FEE2E2",
      badgeLabel: "SOS",
    },
  ],
  [
    "sos_cancel",
    {
      icon: "checkmark-circle",
      accentColor: GLASS_GREEN,
      softBg: "#ECFDF5",
      badgeLabel: "Resolved",
    },
  ],
  [
    "place_event",
    (item) => {
      const eventType =
        typeof item.payload?.event_type === "string"
          ? item.payload.event_type
          : "arrived";
      if (eventType === "left") {
        return {
          icon: "exit-outline",
          accentColor: "#2563EB",
          softBg: "#EFF6FF",
          badgeLabel: "Left place",
        };
      }
      return {
        icon: "enter-outline",
        accentColor: GLASS_GREEN,
        softBg: "#ECFDF5",
        badgeLabel: "Arrived",
      };
    },
  ],
  [
    "low_battery",
    (item) => {
      const rawLevel =
        typeof item.payload?.battery_level === "number"
          ? item.payload.battery_level
          : Number(item.payload?.battery_level);
      const badgeLabel =
        item.payload?.battery_level != null && Number.isFinite(rawLevel)
          ? `${Math.max(0, Math.min(100, Math.round(rawLevel)))}% battery`
          : "Low battery";
      return {
        icon: "battery-dead-outline",
        accentColor: "#D97706",
        softBg: "#FEF3C7",
        badgeLabel,
      };
    },
  ],
]);

/**
 * Registers UI metadata for new notification kinds without editing screen/list code.
 */
export function registerNotificationKind(
  kind: string,
  resolver: KindResolver
): void {
  const normalized = kind.trim().toLowerCase();
  if (normalized) {
    REGISTRY.set(normalized, resolver);
  }
}

/** Resolves icon, color, and category badge for any delivered notification. */
export function resolveNotificationVisual(
  item: UserNotificationDto
): NotificationVisual {
  const resolver = REGISTRY.get(item.kind.toLowerCase());
  if (!resolver) return DEFAULT_VISUAL;
  return typeof resolver === "function" ? resolver(item) : resolver;
}

/**
 * Extracts a map focus target from either a stored notification payload or an
 * incoming OS push data map.
 */
export function parseMapFocusFromPayload(
  payload: Record<string, unknown> | null | undefined,
  fallback?: {
    circleId?: string | null;
    userId?: string | null;
    kind?: string | null;
  }
): PendingMapFocus | null {
  const data = payload ?? {};
  const circleId =
    (typeof data.circle_id === "string" && data.circle_id) ||
    fallback?.circleId ||
    null;
  const userId =
    (typeof data.user_id === "string" && data.user_id) ||
    fallback?.userId ||
    null;
  const rawLat =
    data.lat != null && data.lat !== ""
      ? typeof data.lat === "number"
        ? data.lat
        : Number(data.lat)
      : NaN;
  const rawLng =
    data.lng != null && data.lng !== ""
      ? typeof data.lng === "number"
        ? data.lng
        : Number(data.lng)
      : NaN;
  const lat = Number.isFinite(rawLat) ? rawLat : null;
  const lng = Number.isFinite(rawLng) ? rawLng : null;
  const eventId =
    typeof data.event_id === "string" && data.event_id ? data.event_id : null;
  const kindRaw =
    (typeof data.type === "string" && data.type) ||
    (typeof data.kind === "string" && data.kind) ||
    fallback?.kind ||
    null;
  const placeId =
    typeof data.place_id === "string" && data.place_id.trim()
      ? data.place_id.trim()
      : null;
  const placeName =
    typeof data.place_name === "string" && data.place_name.trim()
      ? data.place_name.trim()
      : null;
  const rawEventType =
    typeof data.event_type === "string" ? data.event_type.trim().toLowerCase() : null;
  const eventType =
    rawEventType === "arrived" || rawEventType === "left" ? rawEventType : null;
  const rawBattery =
    data.battery_level != null && data.battery_level !== ""
      ? typeof data.battery_level === "number"
        ? data.battery_level
        : Number(data.battery_level)
      : NaN;
  const batteryLevel =
    Number.isFinite(rawBattery) && rawBattery >= 0 && rawBattery <= 100
      ? Math.round(rawBattery)
      : null;

  if (!circleId && !userId && !eventId && !placeId && (lat === null || lng === null)) {
    return null;
  }
  return {
    circleId,
    userId,
    lat,
    lng,
    ...(kindRaw ? { kind: kindRaw.toLowerCase() } : {}),
    ...(eventId ? { eventId } : {}),
    ...(placeId ? { placeId } : {}),
    ...(placeName ? { placeName } : {}),
    ...(eventType ? { eventType } : {}),
    ...(batteryLevel !== null ? { batteryLevel } : {}),
  };
}

/** Extracts map focus target if the notification relates to a member/location. */
export function resolveNotificationMapFocus(
  item: UserNotificationDto
): PendingMapFocus | null {
  const base = parseMapFocusFromPayload(item.payload, {
    circleId: item.circleId,
    userId: item.actorUserId,
    kind: item.kind,
  });
  if (!base) return null;
  const eventId = base.eventId ?? (item.eventRef?.trim() || null);
  return {
    ...base,
    ...(eventId ? { eventId } : {}),
    ...(item.createdAt ? { createdAt: item.createdAt } : {}),
    ...(item.title ? { title: item.title } : {}),
    ...(item.body ? { body: item.body } : {}),
    ...(item.actorName ? { actorName: item.actorName } : {}),
    fromInbox: true,
  };
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Formats Today / Yesterday / short weekday-date section labels. */
function daySectionTitle(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recent";
  const diffDays = Math.round(
    (startOfLocalDay(new Date()).getTime() - startOfLocalDay(date).getTime()) /
      86_400_000
  );
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Formats compact clock or relative time for notification rows. */
export function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  const ms = date.getTime();
  if (Number.isNaN(ms)) return "";
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Groups pre-sorted notifications by local calendar day for SectionList rendering. */
export function groupNotificationsByDay(
  items: UserNotificationDto[]
): NotificationDayGroup[] {
  const groups: NotificationDayGroup[] = [];
  for (const item of items) {
    const title = daySectionTitle(item.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.title === title) {
      last.data.push(item);
    } else {
      groups.push({ title, data: [item] });
    }
  }
  return groups;
}
