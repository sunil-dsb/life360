/**
 * Builds the compact callout content shown on a member pin.
 *
 * Always returns something to show, even when presence data is missing or
 * stale , the map is never a blank bubble.
 */
import { formatDuration, sinceLabel, placeKindFromName } from "./geo";
import { isSharingPaused } from "./sharing";
import { describeTrackingStatus } from "./trackingStatus";
import type { MemberLocation, MemberPresence } from "../types";

export interface CalloutContent {
  /** Icon tile background color (color keyed off place kind or status). */
  iconBg: string;
  /** Ionicons icon name. */
  iconName: string;
  /** Top label, e.g. "Here for", "On the move", "Last seen". */
  label: string;
  /** Top value, e.g. "7 hrs, 51 mins". */
  value: string;
  /** Subtitle line: address / place name / battery, falling back to , . */
  sub: string;
  /** Whether the content reflects live presence data. */
  live: boolean;
}

const DEFAULT_ICON_BG = "#9CA3AF";
const DEFAULT_ICON_NAME = "location-outline";

export function buildCallout(member: MemberLocation, presence: MemberPresence | null): CalloutContent {
  const place = presence?.place;
  const duration = presence?.durationMinutes ?? 0;
  const since = presence?.since ?? member.lastSeenAt;
  const lastSeen = presence?.lastSeenAt ?? member.lastSeenAt;
  const status = presence?.status ?? member.status;
  const trackingStatus = presence?.trackingStatus ?? member.trackingStatus;
  const trackingReason = presence?.trackingReason ?? member.trackingReason;

  const trackingCopy = describeTrackingStatus(trackingStatus, trackingReason);
  if (trackingCopy) {
    const isPaused = trackingReason === "sharing_paused";
    return {
      iconBg: isPaused ? "#7C3AED" : "#9CA3AF",
      iconName: isPaused
        ? "pause-circle-outline"
        : trackingCopy.title.startsWith("Offline")
          ? "wifi-outline"
          : trackingCopy.stopped
            ? "alert-circle-outline"
            : "time-outline",
      label: trackingCopy.title,
      value: lastSeen ? `Last seen ${sinceLabel(lastSeen)}` : "No recent location",
      sub: trackingCopy.detail,
      live: false,
    };
  }

  if (isSharingPaused(member, presence)) {
    const time = sinceLabel(presence?.lastSeenAt ?? member.lastSeenAt);
    return {
      iconBg: "#7C3AED",
      iconName: "pause-circle",
      label: "Sharing paused",
      value: time ? `Last seen ${time}` : "Location hidden",
      sub: "Location sharing is turned off on their device.",
      live: false,
    };
  }

  if (place) {
    const kind = place.kind ?? placeKindFromName(place.name ?? "");
    return {
      iconBg: iconBgForKind(kind),
      iconName: iconForKind(kind),
      label: "Here for",
      value: formatDuration(duration),
      sub: place.name ?? "At place",
      live: true,
    };
  }

  const speedPaused =
    member.speedSharingPaused === true ||
    presence?.speedSharingPaused === true;

  if (status === "moving") {
    return {
      iconBg: "#10B981",
      iconName: "navigate-outline",
      label: "On the move",
      value: speedPaused ? "Speed paused" : ",",
      sub: batterySub(member, presence),
      live: presence != null,
    };
  }

  if (status === "idle") {
    return {
      iconBg: "#F59E0B",
      iconName: "time-outline",
      label: "Idle",
      value: since ? `Since ${sinceLabel(since)}` : ",",
      sub: batterySub(member, presence),
      live: presence != null,
    };
  }

  if (status === "offline") {
    return {
      iconBg: "#9CA3AF",
      iconName: "wifi-outline",
      label: "Offline or app closed",
      value: since ? `Last seen ${sinceLabel(since)}` : "Last seen",
      sub: "Their device is offline or the SafeCordon app is closed.",
      live: false,
    };
  }

  // No usable presence: fall back to member battery / last seen so the pin is
  // never blank.
  return {
    iconBg: DEFAULT_ICON_BG,
    iconName: DEFAULT_ICON_NAME,
    label: since ? "Last seen" : ",",
    value: since ? sinceLabel(since) : ",",
    sub: batterySub(member, presence),
    live: false,
  };
}

function batterySub(
  member: MemberLocation,
  presence: MemberPresence | null
): string {
  if (member.batterySharingPaused || presence?.batterySharingPaused) {
    return "Battery paused";
  }
  const level = presence?.batteryLevel ?? member.batteryLevel;
  const isCharging = presence?.isCharging ?? member.isCharging;
  if (level != null) {
    return `${level}%${isCharging ? " · charging" : ""}`;
  }
  return ",";
}

function iconBgForKind(kind: string): string {
  switch (kind) {
    case "home": return "#10B981";
    case "work": return "#3B82F6";
    case "school": return "#8B5CF6";
    case "fitness": return "#EF4444";
    case "shop": return "#F59E0B";
    default: return DEFAULT_ICON_BG;
  }
}

function iconForKind(kind: string): string {
  switch (kind) {
    case "home": return "home";
    case "work": return "briefcase";
    case "school": return "school";
    case "fitness": return "fitness";
    case "shop": return "cart";
    default: return DEFAULT_ICON_NAME;
  }
}
