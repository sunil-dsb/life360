import { getCurrentUserId, requireUserId, supabase } from "@/lib/supabase";
import type { NotificationFilter, UserNotificationDto } from "../types";

export const NOTIFICATIONS_PAGE_SIZE = 30;

function mapNotification(row: any): UserNotificationDto {
  const payload =
    row?.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};
  return {
    id: String(row.id),
    userId: String(row.user_id),
    circleId: typeof row.circle_id === "string" ? row.circle_id : null,
    kind: typeof row.kind === "string" ? row.kind : "general",
    category: typeof row.category === "string" ? row.category : "general",
    title: typeof row.title === "string" ? row.title : "Notification",
    body: typeof row.body === "string" ? row.body : "",
    actorUserId:
      typeof row.actor_user_id === "string" ? row.actor_user_id : null,
    actorName: typeof row.actor_name === "string" ? row.actor_name : null,
    eventRef: typeof row.event_ref === "string" ? row.event_ref : null,
    actionUrl: typeof row.action_url === "string" ? row.action_url : null,
    payload,
    readAt: typeof row.read_at === "string" ? row.read_at : null,
    createdAt: String(row.created_at),
  };
}

/** Fetches a paginated, optionally filtered page of delivered notifications. */
export async function getMyNotifications(options?: {
  limit?: number;
  beforeCreatedAt?: string | null;
  beforeId?: string | null;
  filter?: NotificationFilter;
  circleId?: string | null;
}): Promise<UserNotificationDto[]> {
  await requireUserId();
  const filter = options?.filter ?? "all";
  const category =
    filter === "sos" || filter === "places" || filter === "battery"
      ? filter
      : null;
  const unreadOnly = filter === "unread";
  const circleId = options?.circleId ?? null;

  const baseParams = {
    p_limit: options?.limit ?? NOTIFICATIONS_PAGE_SIZE,
    p_before_created_at: options?.beforeCreatedAt ?? null,
    p_before_id: options?.beforeId ?? null,
    p_category: category,
    p_unread_only: unreadOnly,
  };

  let { data, error } = circleId
    ? await supabase.rpc("get_my_notifications", {
        ...baseParams,
        p_circle_id: circleId,
      })
    : await supabase.rpc("get_my_notifications", baseParams);

  // Graceful fallback if migration 0033 (p_circle_id) is not applied yet.
  if (
    circleId &&
    error &&
    (error.code === "PGRST202" ||
      /could not find the function|p_circle_id/i.test(error.message ?? ""))
  ) {
    const fallback = await supabase.rpc("get_my_notifications", baseParams);
    data = Array.isArray(fallback.data)
      ? fallback.data.filter((row: any) => row?.circle_id === circleId)
      : fallback.data;
    error = fallback.error;
  }

  if (error) throw new Error(error.message);
  return (Array.isArray(data) ? data : []).map(mapNotification);
}

/** Returns current unread notification count for the signed-in user. */
export async function getUnreadNotificationCount(): Promise<number> {
  const userId = await getCurrentUserId();
  if (!userId) return 0;

  const { data, error } = await supabase.rpc("get_unread_notification_count");
  if (error) return 0;
  return typeof data === "number" && Number.isFinite(data) ? Math.max(0, data) : 0;
}

/**
 * Marks specific notification IDs (or all unread when omitted) as read and
 * returns the updated remaining unread count.
 */
export async function markNotificationsRead(
  ids?: string[] | null
): Promise<number> {
  await requireUserId();
  const { data, error } = await supabase.rpc("mark_notifications_read", {
    p_ids: ids && ids.length > 0 ? ids : null,
  });
  if (error) throw new Error(error.message);
  return typeof data === "number" && Number.isFinite(data) ? Math.max(0, data) : 0;
}

/** Deletes a single notification from the signed-in user's inbox. */
export async function deleteUserNotification(id: string): Promise<boolean> {
  await requireUserId();
  const { data, error } = await supabase.rpc("delete_user_notification", {
    p_id: id,
  });
  if (error) throw new Error(error.message);
  return Boolean(data);
}
