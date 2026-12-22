import type { TrackingReason, TrackingStatus } from "../types";

export interface TrackingStatusCopy {
  /** Short headline suitable for a card, list row, or map callout. */
  title: string;
  /** Plain-language explanation of why updates stopped or slowed. */
  detail: string;
  /** True when the member is not currently sharing fresh location updates. */
  stopped: boolean;
}

/**
 * Turn the server-reported tracking status/reason into honest user-facing
 * copy. `offline` is intentionally worded as "offline or app closed": the
 * server cannot distinguish a lost connection from a force-closed app.
 */
export function describeTrackingStatus(
  status?: TrackingStatus | null,
  reason?: TrackingReason | null,
): TrackingStatusCopy | null {
  switch (reason) {
    case "sharing_paused":
      return {
        title: "Sharing paused",
        detail: "Location sharing is turned off on their device.",
        stopped: true,
      };
    case "permission_denied":
      return {
        title: "Location permission off",
        detail: "Location permission is turned off for SafeCordon on their device.",
        stopped: true,
      };
    case "service_stopped":
      return {
        title: "Location tracking stopped",
        detail: "Location tracking was stopped on their device.",
        stopped: true,
      };
    case "no_recent_location":
      return {
        title: "No recent location",
        detail: "Their app is running, but no recent location has been received.",
        stopped: true,
      };
    default:
      break;
  }

  switch (status) {
    case "stopped_updating":
      return {
        title: "Location stopped updating",
        detail: "Their device stopped sending location updates.",
        stopped: true,
      };
    case "offline":
      return {
        title: "Offline or app closed",
        detail: "Their device is offline or the SafeCordon app is closed.",
        stopped: true,
      };
    case "stale":
      return {
        title: "Location may be delayed",
        detail: "Their last location update is a few minutes old.",
        stopped: false,
      };
    default:
      return null;
  }
}
