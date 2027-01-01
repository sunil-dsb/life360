import { supabase } from "@/lib/supabase";
import type {
  AccountDataExport,
  DataExportCircle,
  DataExportDevice,
  DataExportEmergencyContact,
  DataExportHistoryPoint,
  DataExportLiveLocation,
  DataExportNotificationPreferences,
  DataExportPlace,
  DataExportProfile,
  DataExportSummary,
} from "../types";

function asArray<T = any>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function exportTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(value);
  return match ? `${match[1]}:${match[2]}` : value;
}

function isGoogleLinked(user: {
  app_metadata?: Record<string, unknown>;
  identities?: { provider?: string }[];
} | null | undefined): boolean {
  if (!user) return false;
  if (user.app_metadata?.provider === "google") return true;
  if (
    Array.isArray(user.app_metadata?.providers) &&
    (user.app_metadata.providers as unknown[]).includes("google")
  ) {
    return true;
  }
  return Array.isArray(user.identities)
    ? user.identities.some((i) => i.provider === "google")
    : false;
}

function mapExport(raw: any, authUser: any): AccountDataExport {
  const rawProfile = raw?.profile ?? {};
  const profile: DataExportProfile = {
    id: rawProfile.id ?? authUser?.id ?? "",
    displayName: rawProfile.display_name ?? null,
    phone: rawProfile.phone ?? null,
    avatarUrl: rawProfile.avatar_url ?? null,
    sharingEnabled: rawProfile.sharing_enabled !== false,
    batterySharingEnabled: rawProfile.share_battery_enabled !== false,
    speedSharingEnabled: rawProfile.share_speed_enabled !== false,
    email: authUser?.email ?? null,
    googleLinked: isGoogleLinked(authUser),
    updatedAt: rawProfile.updated_at ?? null,
  };

  const circles: DataExportCircle[] = asArray(raw?.circles).map((c) => ({
    id: c.id,
    name: c.name ?? "",
    icon: c.icon ?? null,
    role: c.role ?? "member",
    joinedAt: c.joined_at ?? null,
    createdAt: c.created_at ?? null,
  }));

  const places: DataExportPlace[] = asArray(raw?.places).map((p) => ({
    id: p.id,
    circleId: p.circle_id,
    name: p.name ?? "",
    lat: asNumber(p.lat),
    lng: asNumber(p.lng),
    radiusMeters: asNumber(p.radius_meters),
    createdBy: p.created_by ?? null,
    createdAt: p.created_at ?? null,
    assignedToAll: p.assigned_to_all !== false,
    assignedMemberIds: Array.isArray(p.assigned_member_ids)
      ? p.assigned_member_ids.filter((id: unknown): id is string => typeof id === "string")
      : [],
  }));

  const emergencyContacts: DataExportEmergencyContact[] = asArray(
    raw?.emergency_contacts
  ).map((c) => ({
    id: c.id,
    name: c.name ?? "",
    phone: c.phone ?? "",
    relationship: c.relationship ?? null,
    createdAt: c.created_at ?? null,
    updatedAt: c.updated_at ?? null,
  }));

  const rawPrefs = raw?.notification_preferences;
  const notificationPreferences: DataExportNotificationPreferences | null = rawPrefs
    ? {
        placeAlerts: rawPrefs.place_alerts !== false,
        lowBatteryAlerts: rawPrefs.low_battery_alerts !== false,
        quietHoursEnabled: rawPrefs.quiet_hours_enabled === true,
        quietStart: exportTime(rawPrefs.quiet_start),
        quietEnd: exportTime(rawPrefs.quiet_end),
        timezone: rawPrefs.timezone ?? null,
        updatedAt: rawPrefs.updated_at ?? null,
      }
    : null;

  const devices: DataExportDevice[] = asArray(raw?.devices).map((d) => ({
    id: d.id,
    deviceName: d.device_name ?? "",
    platform: d.platform ?? "unknown",
    osVersion: d.os_version ?? null,
    appVersion: d.app_version ?? null,
    lastActiveAt: d.last_active_at ?? null,
    revokedAt: d.revoked_at ?? null,
    createdAt: d.created_at ?? null,
  }));

  const rawLive = raw?.live_location;
  const liveLocation: DataExportLiveLocation | null = rawLive
    ? {
        lat: asNumber(rawLive.lat),
        lng: asNumber(rawLive.lng),
        batteryLevel: asNullableNumber(rawLive.battery_level),
        isCharging: rawLive.is_charging === true,
        accuracyMeters: asNullableNumber(rawLive.accuracy_meters),
        speedMps: asNullableNumber(rawLive.speed_mps),
        recordedAt: rawLive.recorded_at ?? null,
        updatedAt: rawLive.updated_at ?? null,
      }
    : null;

  const locationHistory: DataExportHistoryPoint[] = asArray(
    raw?.location_history
  ).map((p) => ({
    lat: asNumber(p.lat),
    lng: asNumber(p.lng),
    batteryLevel: asNullableNumber(p.battery_level),
    recordedAt: p.recorded_at,
  }));

  return {
    exportedAt: raw?.exported_at ?? new Date().toISOString(),
    retentionDays: asNumber(raw?.retention_days, 30),
    profile,
    circles,
    places,
    emergencyContacts,
    notificationPreferences,
    devices,
    liveLocation,
    locationHistory,
  };
}

export async function exportMyData(): Promise<AccountDataExport> {
  const [{ data, error }, { data: authData }] = await Promise.all([
    supabase.rpc("export_my_data"),
    supabase.auth.getUser(),
  ]);

  if (error) {
    if (error.code === "42501") {
      throw new Error("Please sign in again to export your data.");
    }
    throw new Error(error.message || "Could not export your data.");
  }

  const raw = Array.isArray(data) ? data[0] : data;
  if (!raw || typeof raw !== "object") {
    throw new Error("The export did not return any data.");
  }

  return mapExport(raw, authData.user);
}

export function summarizeDataExport(data: AccountDataExport): DataExportSummary {
  const history = data.locationHistory;
  return {
    circles: data.circles.length,
    places: data.places.length,
    emergencyContacts: data.emergencyContacts.length,
    devices: data.devices.length,
    historyPoints: history.length,
    historyFrom: history.length > 0 ? history[0].recordedAt : null,
    historyTo: history.length > 0 ? history[history.length - 1].recordedAt : null,
  };
}

export function serializeDataExport(data: AccountDataExport): string {
  return JSON.stringify(data, null, 2);
}
