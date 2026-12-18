import Constants from "expo-constants";
import { Platform } from "react-native";

import { getOrCreateDeviceKey } from "@/lib/db";
import { getCurrentUserId, requireUserId, supabase } from "@/lib/supabase";
import type { UserDeviceDto } from "../types";

let loginSyncInProgress = false;

function mapDeviceRow(row: any, currentKey: string): UserDeviceDto {
  const platform =
    row.platform === "android" || row.platform === "ios" || row.platform === "web"
      ? row.platform
      : "unknown";
  return {
    id: row.id,
    userId: row.user_id,
    deviceKey: row.device_key,
    deviceName: row.device_name,
    platform,
    osVersion: row.os_version ?? null,
    appVersion: row.app_version ?? null,
    lastActiveAt: row.last_active_at,
    revokedAt: row.revoked_at ?? null,
    createdAt: row.created_at,
    isCurrent: row.device_key === currentKey,
  };
}

function currentDeviceMetadata() {
  const platform =
    Platform.OS === "android" || Platform.OS === "ios" || Platform.OS === "web"
      ? Platform.OS
      : "unknown";
  const rawName = Constants.deviceName?.trim();
  const deviceName =
    rawName || (platform === "android" ? "Android phone" : platform === "ios" ? "iPhone" : "Device");
  const osVersion = Platform.Version != null ? `${platform === "android" ? "Android" : "OS"} ${Platform.Version}` : null;
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";
  return { deviceName, platform, osVersion, appVersion };
}

export function isDeviceLoginSyncInProgress(): boolean {
  return loginSyncInProgress;
}

/**
 * Registers or heartbeats the current device with Supabase.
 * When `isLogin` is false and another session remotely revoked this device,
 * returns `{ revoked: true }` so the caller signs this device out cleanly.
 */
export async function syncCurrentDevice(options?: {
  isLogin?: boolean;
}): Promise<{ revoked: boolean; device?: UserDeviceDto }> {
  const isLogin = options?.isLogin === true;
  if (isLogin) loginSyncInProgress = true;
  try {
    const userId = await getCurrentUserId();
    if (!userId) return { revoked: false };

    const deviceKey = await getOrCreateDeviceKey();
    const meta = currentDeviceMetadata();

    const { data, error } = await supabase.rpc("register_user_device", {
      p_device_key: deviceKey,
      p_device_name: meta.deviceName,
      p_platform: meta.platform,
      p_os_version: meta.osVersion,
      p_app_version: meta.appVersion,
      p_is_login: isLogin,
    });

    if (error) {
      return { revoked: false };
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.id) return { revoked: false };
    const mapped = mapDeviceRow(row, deviceKey);
    return { revoked: !isLogin && mapped.revokedAt !== null, device: mapped };
  } catch {
    return { revoked: false };
  } finally {
    if (isLogin) loginSyncInProgress = false;
  }
}

/** Lists active signed-in devices for the current user, with `isCurrent` flagged. */
export async function getMyDevices(): Promise<UserDeviceDto[]> {
  await requireUserId();
  const [currentKey, { data, error }] = await Promise.all([
    getOrCreateDeviceKey(),
    supabase.rpc("get_my_devices"),
  ]);
  if (error) throw new Error(error.message);
  return ((data as any[] | null) ?? []).map((row) => mapDeviceRow(row, currentKey));
}

/** Remotely revokes a signed-in device session by its row ID. */
export async function revokeDevice(deviceId: string): Promise<void> {
  await requireUserId();
  const { error } = await supabase.rpc("revoke_user_device", {
    p_device_id: deviceId,
  });
  if (error) throw new Error(error.message);
}

/** Best-effort marks the current device inactive during local sign-out. */
export async function revokeCurrentDeviceOnSignOut(): Promise<void> {
  try {
    const userId = await getCurrentUserId();
    if (!userId) return;
    const deviceKey = await getOrCreateDeviceKey();
    await supabase.rpc("revoke_device_by_key", { p_device_key: deviceKey });
  } catch {
    // Non-blocking: local sign-out must still finish offline.
  }
}
