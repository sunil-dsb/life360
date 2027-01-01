export type NotificationCategory = "sos" | "places" | "circle" | "battery" | "general";

export type NotificationFilter = "all" | "unread" | "sos" | "places" | "battery";

export interface UserNotificationDto {
  id: string;
  userId: string;
  circleId: string | null;
  kind: string;
  category: string;
  title: string;
  body: string;
  actorUserId: string | null;
  actorName: string | null;
  eventRef: string | null;
  actionUrl: string | null;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface PendingMapFocus {
  circleId?: string | null;
  userId?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Event that triggered the focus, used to acknowledge incoming SOS alerts. */
  eventId?: string | null;
  /** Notification kind, e.g. "sos", "sos_cancel", "place_event", "low_battery". */
  kind?: string | null;
  /** Saved place ID when focusing a place arrival/departure alert. */
  placeId?: string | null;
  /** Saved place display name captured in the notification payload. */
  placeName?: string | null;
  /** Place transition type ("arrived" or "left"). */
  eventType?: "arrived" | "left" | null;
  /** Battery percentage captured when a low-battery alert fired. */
  batteryLevel?: number | null;
  /** ISO timestamp when the notification or source event occurred. */
  createdAt?: string | null;
  /** Notification headline for map event context card. */
  title?: string | null;
  /** Notification summary body for map event context card. */
  body?: string | null;
  /** Member display name captured at event time. */
  actorName?: string | null;
  /** True when opened from the in-app Notifications inbox. */
  fromInbox?: boolean;
}

export interface NotificationDayGroup {
  title: string;
  data: UserNotificationDto[];
}
