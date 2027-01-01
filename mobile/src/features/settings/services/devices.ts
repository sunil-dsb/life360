import Constants from "expo-constants";
import { Platform } from "react-native";

import { getLocalValue, getOrCreateDeviceKey, setLocalValue } from "@/lib/db";
import { getCurrentUserId, requireUserId, supabase } from "@/lib/supabase";
import { formatOsVersionLabel, isPassiveSyncRevoked } from "./devicePolicy";
import type { UserDeviceDto } from "../types";

let loginSyncDepth = 0;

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
  const rawRelease =
    platform === "android"
      ? (Platform.constants as { Release?: string | number } | undefined)?.Release
      : undefined;
  const releaseStr =
    rawRelease != null && String(rawRelease).trim().length > 0
      ? String(rawRelease).trim()
      : null;
  const osVersion = releaseStr
    ? `Android ${releaseStr}`
    : Platform.Version != null
      ? formatOsVersionLabel(`${platform === "android" ? "Android" : "OS"} ${Platform.Version}`)
      : null;
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";
  return { deviceName, platform, osVersion, appVersion };
}

export function isDeviceLoginSyncInProgress(): boolean {
  return loginSyncDepth > 0;
}

/**
 * Runs an interactive login flow with login-sync protection active before the
 * auth event fires, preventing `onAuthStateChange` from treating a returning
 * device's prior `revoked_at` timestamp as a remote sign-out.
 */
export async function withDeviceLoginSync<T>(fn: () => Promise<T>): Promise<T> {
  loginSyncDepth += 1;
  try {
    return await fn();
  } finally {
    loginSyncDepth = Math.max(0, loginSyncDepth - 1);
  }
}

async function retireLegacyDeviceKeyIfNeeded(currentKey: string): Promise<void> {
  try {
    const legacyKey = await getLocalValue("legacyDeviceKey");
    if (!legacyKey || legacyKey === currentKey) {
      if (legacyKey) await setLocalValue("legacyDeviceKey", null).catch(() => undefined);
      return;
    }
    const { error } = await supabase.rpc("revoke_device_by_key", {
      p_device_key: legacyKey,
    });
    if (!error) {
      await setLocalValue("legacyDeviceKey", null).catch(() => undefined);
    }
  } catch {
    // Retry on the next device sync if offline.
  }
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    /could not find the function|revoke_other_user_devices/i.test(error.message ?? "")
  );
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
  if (isLogin) loginSyncDepth += 1;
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

    await retireLegacyDeviceKeyIfNeeded(deviceKey);

    const mapped = mapDeviceRow(row, deviceKey);
    return { revoked: isPassiveSyncRevoked(mapped, isLogin), device: mapped };
  } catch {
    return { revoked: false };
  } finally {
    if (isLogin) loginSyncDepth = Math.max(0, loginSyncDepth - 1);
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

/**
 * Remotely revokes every signed-in device except the current phone, also
 * invalidating other Supabase Auth refresh tokens while keeping this device
 * signed in. Falls back gracefully if migration 0018 has not been applied.
 */
export async function revokeOtherDevices(): Promise<{ revokedCount: number }> {
  await requireUserId();
  const currentKey = await getOrCreateDeviceKey();

  const { data, error } = await supabase.rpc("revoke_other_user_devices", {
    p_current_device_key: currentKey,
  });

  let revokedCount = 0;
  if (!error) {
    revokedCount = typeof data === "number" ? data : 0;
  } else if (isMissingRpcError(error)) {
    const devices = await getMyDevices();
    const others = devices.filter((d) => !d.isCurrent);
    await Promise.all(others.map((d) => revokeDevice(d.id)));
    revokedCount = others.length;
  } else {
    throw new Error(error.message);
  }

  // Invalidate other devices' Supabase refresh tokens while keeping this phone's session.
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  return { revokedCount };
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
