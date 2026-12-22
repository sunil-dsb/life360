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

/** Extracts map focus target if the notification relates to a member/location. */
export function resolveNotificationMapFocus(
  item: UserNotificationDto
): PendingMapFocus | null {
  const payload = item.payload ?? {};
  const circleId =
    (typeof payload.circle_id === "string" && payload.circle_id) ||
    item.circleId ||
    null;
  const userId =
    (typeof payload.user_id === "string" && payload.user_id) ||
    item.actorUserId ||
    null;
  const rawLat = typeof payload.lat === "number" ? payload.lat : Number(payload.lat);
  const rawLng = typeof payload.lng === "number" ? payload.lng : Number(payload.lng);
  const lat = Number.isFinite(rawLat) ? rawLat : null;
  const lng = Number.isFinite(rawLng) ? rawLng : null;
  const eventId =
    typeof payload.event_id === "string" && payload.event_id
      ? payload.event_id
      : null;

  if (!circleId && !userId && !eventId && (lat === null || lng === null)) {
    return null;
  }
  return {
    circleId,
    userId,
    lat,
    lng,
    kind: item.kind.toLowerCase(),
    ...(eventId ? { eventId } : {}),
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
