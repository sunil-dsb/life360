import { supabase } from "@/lib/supabase";
import type {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesInput,
} from "../types";

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIMEZONE_RE = /^[A-Za-z0-9_+./-]+$/;

/** Device IANA timezone, falling back to UTC when unavailable. */
export function getDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === "string" && tz.length > 0 && tz.length <= 64 && TIMEZONE_RE.test(tz)) {
      return tz;
    }
  } catch {
    // Fall through to UTC.
  }
  return "UTC";
}

export function validateQuietTime(raw: string): string {
  const trimmed = raw.trim();
  if (!TIME_RE.test(trimmed)) {
    throw new Error("Time must use HH:MM (24-hour) format.");
  }
  return trimmed;
}

function normalizeTime(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  // Postgres `time` comes back as "HH:MM:SS"; keep "HH:MM".
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(value);
  return match ? `${match[1]}:${match[2]}` : "22:00";
}

function toDbTime(hhmm: string): string {
  return `${validateQuietTime(hhmm)}:00`;
}

function notificationError(error: { code?: string; message?: string }): Error {
  const message = error.message?.trim() || "Notification settings request failed.";
  switch (error.code) {
    case "42501":
      return new Error(message || "Please sign in again.");
    case "22023":
      return new Error(message || "Check your notification settings and try again.");
    default:
      return new Error(message);
  }
}

function mapPreferences(row: any): NotificationPreferencesDto {
  return {
    userId: row.user_id,
    placeAlerts: row.place_alerts !== false,
    lowBatteryAlerts: row.low_battery_alerts !== false,
    quietHoursEnabled: row.quiet_hours_enabled === true,
    quietStart: normalizeTime(row.quiet_start),
    quietEnd: normalizeTime(row.quiet_end),
    timezone: row.timezone || "UTC",
    sosMutedUntil:
      typeof row.sos_muted_until === "string" && row.sos_muted_until.trim()
        ? row.sos_muted_until
        : null,
    sosMuteDay:
      typeof row.sos_mute_day === "string" && row.sos_mute_day.trim()
        ? row.sos_mute_day.slice(0, 10)
        : null,
    updatedAt: row.updated_at,
  };
}

/**
 * Loads (creating defaults if needed) the signed-in user's preferences and
 * refreshes the stored timezone to this device's current timezone.
 */
export async function getNotificationPreferences(): Promise<NotificationPreferencesDto> {
  const { data, error } = await supabase.rpc("get_my_notification_preferences", {
    p_timezone: getDeviceTimezone(),
  });
  if (error) throw notificationError(error);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.user_id) {
    throw new Error("Could not load notification settings.");
  }
  return mapPreferences(row);
}

export async function updateNotificationPreferences(
  input: UpdateNotificationPreferencesInput
): Promise<NotificationPreferencesDto> {
  const quietStart = validateQuietTime(input.quietStart);
  const quietEnd = validateQuietTime(input.quietEnd);
  if (quietStart === quietEnd) {
    throw new Error("Quiet hours start and end must be different.");
  }

  const { data, error } = await supabase.rpc("update_my_notification_preferences", {
    p_place_alerts: input.placeAlerts,
    p_low_battery_alerts: input.lowBatteryAlerts,
    p_quiet_hours_enabled: input.quietHoursEnabled,
    p_quiet_start: toDbTime(quietStart),
    p_quiet_end: toDbTime(quietEnd),
    p_timezone: getDeviceTimezone(),
  });
  if (error) throw notificationError(error);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.user_id) {
    throw new Error("Could not save notification settings.");
  }
  return mapPreferences(row);
}

/**
 * Sets or clears the once-a-day, max 2-hour SOS alarm mute.
 * Pass `minutes = 0` to turn the SOS alarm back on early (daily slot stays used).
 */
export async function setSosAlarmMute(
  minutes: number
): Promise<NotificationPreferencesDto> {
  const { data, error } = await supabase.rpc("set_sos_alarm_mute", {
    p_minutes: Math.max(0, Math.min(120, Math.round(minutes))),
    p_timezone: getDeviceTimezone(),
  });
  if (error) throw notificationError(error);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.user_id) {
    throw new Error("Could not update SOS alarm pause.");
  }
  return mapPreferences(row);
}

export interface CircleSosMutedMember {
  userId: string;
  mutedUntil: string;
}

/**
 * Returns other circle members who currently have their SOS alarm muted so the
 * sender knows not to rely on those phones ringing loudly. Returns [] safely if
 * migration 0027 has not been applied yet.
 */
export async function getCircleSosMutedMembers(
  circleId: string
): Promise<CircleSosMutedMember[]> {
  const { data, error } = await supabase.rpc("get_circle_sos_muted_members", {
    p_circle_id: circleId,
  });
  if (error) return [];
  return (Array.isArray(data) ? data : [])
    .filter(
      (row: any) =>
        row &&
        typeof row.user_id === "string" &&
        typeof row.muted_until === "string"
    )
    .map((row: any) => ({
      userId: String(row.user_id),
      mutedUntil: String(row.muted_until),
    }));
}

/** Locale-aware label for an "HH:MM" string, e.g. "10:00 PM". */
export function formatQuietTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map((n) => Number(n));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  try {
    return new Date(2000, 0, 1, h, m).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return hhmm;
  }
}

export function formatTimezoneLabel(timezone: string): string {
  const cleaned = timezone.replace(/_/g, " ").trim();
  return cleaned || "UTC";
}
