import { useAuthStore } from "@/features/auth/store/authStore";
import { useCirclesStore } from "@/features/circles/store/circlesStore";
import { getFallbackCircleId } from "@/features/circles/services/circles";
import { clearLocalGeofenceForCircle } from "@/features/locations/services/localGeofence";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import { usePlacesStore } from "@/features/places/store/placesStore";
import {
  getPendingCircleSharing,
  setCircleId,
  setPendingCircleSharing,
} from "@/lib/db";

/**
 * Returns true when an error indicates the caller is no longer a member of a
 * circle (or the circle was deleted), while excluding auth/session/network errors.
 */
export function isCircleAccessLostError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = e?.code ?? "";
  const msg = (e?.message ?? (typeof err === "string" ? err : "")).toLowerCase();

  if (
    msg.includes("not authenticated") ||
    msg.includes("sign in") ||
    msg.includes("jwt")
  ) {
    return false;
  }

  if (code === "P0002") return true;
  if (
    code === "42501" &&
    (msg.includes("not a member") || msg.includes("circle"))
  ) {
    return true;
  }

  return (
    msg.includes("circle not found") ||
    msg.includes("not a member of this circle") ||
    msg.includes("you are not a member of this circle")
  );
}

async function removePendingCircleSharing(circleId: string): Promise<void> {
  const pending = await getPendingCircleSharing().catch(() => ({} as Record<string, boolean>));
  if (!(circleId in pending)) return;
  const next = { ...pending };
  delete next[circleId];
  await setPendingCircleSharing(next).catch(() => undefined);
}

/**
 * Clears local SQLite geofence records, pending per-circle sharing overrides,
 * notification focus/badge, and optionally active in-memory member/place
 * stores after leaving, deleting, or losing access to a circle.
 */
export async function clearCircleClientCaches(
  circleId: string,
  options?: { clearActiveStores?: boolean }
): Promise<void> {
  const clearActiveStores = options?.clearActiveStores !== false;

  if (clearActiveStores) {
    useLocationStore.getState().clear();
    usePlacesStore.getState().setPlaces([]);
  }

  const circlesStore = useCirclesStore.getState();
  if (circlesStore.currentCircle?.id === circleId) {
    circlesStore.clearCurrentCircle();
  }

  const inboxStore = useNotificationInboxStore.getState();
  if (inboxStore.pendingMapFocus?.circleId === circleId) {
    inboxStore.setPendingMapFocus(null);
  }

  await Promise.all([
    clearLocalGeofenceForCircle(circleId).catch(() => undefined),
    removePendingCircleSharing(circleId).catch(() => undefined),
  ]);

  void useNotificationInboxStore.getState().refreshUnreadCount();
}

/**
 * Full client cleanup after voluntarily leaving or deleting a circle:
 * clears all local state for the exited circle, switches the saved active
 * circle to the user's next remaining circle (or null), and refreshes the
 * notification unread badge.
 */
export async function cleanupAfterCircleExit(
  exitedCircleId: string
): Promise<string | null> {
  const nextCircleId = await getFallbackCircleId(exitedCircleId).catch(() => null);
  await clearCircleClientCaches(exitedCircleId, { clearActiveStores: true });
  await setCircleId(nextCircleId).catch(() => undefined);
  useAuthStore.getState().setActiveCircleId(nextCircleId);
  return nextCircleId;
}
