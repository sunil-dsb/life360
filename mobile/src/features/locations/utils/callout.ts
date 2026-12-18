/**
 * Builds the compact callout content shown on a member pin.
 *
 * Always returns something to show, even when presence data is missing or
 * stale , the map is never a blank bubble.
 */
import { formatDuration, sinceLabel, placeKindFromName } from "./geo";
import { isSharingPaused } from "./sharing";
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
  const status = presence?.status ?? member.status;
  const trackingStatus = presence?.trackingStatus ?? member.trackingStatus;
  const trackingReason = presence?.trackingReason ?? member.trackingReason;

  if (trackingStatus === "stopped_updating") {
    return {
      iconBg: "#9CA3AF",
      iconName: "pause-circle-outline",
      label:
        trackingReason === "sharing_paused"
          ? "Sharing paused"
          : trackingReason === "permission_denied"
            ? "Permission off"
            : "Stopped updating",
      value: since ? `Last seen ${sinceLabel(since)}` : "No recent location",
      sub: batterySub(member),
      live: false,
    };
  }

  if (trackingStatus === "offline") {
    return {
      iconBg: "#9CA3AF",
      iconName: "wifi-outline",
      label: "Offline",
      value: since ? `Last seen ${sinceLabel(since)}` : "Last seen",
      sub: batterySub(member),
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
      sub: batterySub(member),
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

  if (status === "moving") {
    return {
      iconBg: "#10B981",
      iconName: "navigate-outline",
      label: "On the move",
      value: ",",
      sub: batterySub(member),
      live: presence != null,
    };
  }

  if (status === "idle") {
    return {
      iconBg: "#F59E0B",
      iconName: "time-outline",
      label: "Idle",
      value: since ? `Since ${sinceLabel(since)}` : ",",
      sub: batterySub(member),
      live: presence != null,
    };
  }

  if (status === "offline") {
    return {
      iconBg: "#9CA3AF",
      iconName: "wifi-outline",
      label: "Offline",
      value: since ? `Last seen ${sinceLabel(since)}` : "Last seen",
      sub: batterySub(member),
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
    sub: batterySub(member),
    live: false,
  };
}

function batterySub(member: MemberLocation): string {
  if (member.batteryLevel != null) {
    return `${member.batteryLevel}%${member.isCharging ? " · charging" : ""}`;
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
