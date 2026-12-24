/**
 * Pure policy helpers for per-circle location sharing.
 * Kept dependency-free so Node unit tests verify every state transition.
 */

export interface CircleSharingOption {
  circleId: string;
  name: string;
  icon: string;
  memberCount: number;
  locationSharingEnabled: boolean;
}

export function formatCircleSharingSummary(
  circles: readonly CircleSharingOption[],
  masterPaused: boolean,
): string {
  if (masterPaused) return "Paused for all circles";
  const total = circles.length;
  if (total === 0) return "No circles yet";
  const enabled = circles.filter((c) => c.locationSharingEnabled).length;
  if (enabled === 0) return "No circles selected";
  if (enabled === total) {
    return total === 1 ? "All circles (1)" : `All circles (${total} of ${total})`;
  }
  return `Selected circles (${enabled} of ${total})`;
}

export function shouldPromptPauseAll(
  circles: readonly CircleSharingOption[],
  targetCircleId: string,
  nextEnabled: boolean,
): boolean {
  if (nextEnabled) return false;
  const remainingEnabled = circles.filter((c) =>
    c.circleId === targetCircleId ? false : c.locationSharingEnabled,
  ).length;
  return remainingEnabled === 0;
}

export function mergePendingCircleSharing(
  serverCircles: readonly CircleSharingOption[],
  pendingOverrides: Readonly<Record<string, boolean>>,
): CircleSharingOption[] {
  return serverCircles.map((circle) => {
    if (Object.prototype.hasOwnProperty.call(pendingOverrides, circle.circleId)) {
      return {
        ...circle,
        locationSharingEnabled: pendingOverrides[circle.circleId] === true,
      };
    }
    return circle;
  });
}

export function shouldKeepLocalGeofenceActive(
  circleId: string | null | undefined,
  myCircleSharingPaused: boolean,
  masterPaused: boolean,
): boolean {
  return Boolean(circleId) && !myCircleSharingPaused && !masterPaused;
}
