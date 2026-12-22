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
}

export interface NotificationDayGroup {
  title: string;
  data: UserNotificationDto[];
}
