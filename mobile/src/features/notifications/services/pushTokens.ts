import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { getLocalValue, getOrCreateDeviceKey, setLocalValue } from "@/lib/db";
import { getCurrentUserId, supabase } from "@/lib/supabase";

export type PushProvider = "fcm" | "apns";

function providerForPlatform(): PushProvider {
  return Platform.OS === "ios" ? "apns" : "fcm";
}

/**
 * Android channels referenced by FCM HTTP v1 messages. `sos_ring` and `places`
 * must exist before notifications arrive or Android ignores the channel
 * metadata (priority, sound, vibration) and falls back to the default channel.
 * `sos` is kept as a fallback for devices that already created it.
 */
export async function ensurePushNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  const AndroidImportance = (Notifications as any).AndroidImportance;
  const AndroidAudioUsage = (Notifications as any).AndroidAudioUsage;
  const AndroidAudioContentType = (Notifications as any).AndroidAudioContentType;
  const AndroidNotificationVisibility = (Notifications as any).AndroidNotificationVisibility;

  await Promise.all([
    Notifications.setNotificationChannelAsync("default", {
      name: "SafeCordon",
      importance: AndroidImportance?.HIGH ?? 6,
    }).catch(() => undefined),
    Notifications.setNotificationChannelAsync("sos", {
      name: "SOS alerts",
      description: "Emergency alerts from circle members",
      importance: AndroidImportance?.MAX ?? 7,
      enableVibrate: true,
      vibrationPattern: [0, 400, 200, 400],
      bypassDnd: false,
    }).catch(() => undefined),
    // Dedicated alarm-stream channel for SOS. Mirrors how Traxl rings the
    // receiver: loud alarm sound, alarm volume, vibration, public lockscreen.
    // A new channel id is required because Android channel settings are
    // immutable once created on a device.
    Notifications.setNotificationChannelAsync("sos_ring", {
      name: "SOS alarm",
      description: "Loud emergency alarm from circle members",
      importance: AndroidImportance?.MAX ?? 7,
      sound: "sos_alarm.mp3",
      audioAttributes: {
        usage: AndroidAudioUsage?.ALARM ?? 4,
        contentType: AndroidAudioContentType?.SONIFICATION ?? 4,
      },
      enableVibrate: true,
      vibrationPattern: [0, 400, 200, 400, 200, 400, 200, 400],
      bypassDnd: false,
      lockscreenVisibility: AndroidNotificationVisibility?.PUBLIC ?? 1,
      showBadge: true,
    }).catch(() => undefined),
    Notifications.setNotificationChannelAsync("places", {
      name: "Place alerts",
      description: "Arrivals and departures from saved places",
      importance: AndroidImportance?.HIGH ?? 6,
      enableVibrate: true,
    }).catch(() => undefined),
    Notifications.setNotificationChannelAsync("battery", {
      name: "Low battery alerts",
      description: "Alerts when a circle member's phone battery drops below 15%",
      importance: AndroidImportance?.HIGH ?? 6,
      enableVibrate: true,
    }).catch(() => undefined),
  ]);
}

async function registerTokenValue(
  token: string,
  provider: PushProvider = providerForPlatform()
): Promise<boolean> {
  const userId = await getCurrentUserId();
  if (!userId || !token) return false;
  const deviceId = await getOrCreateDeviceKey().catch(() => null);
  const { error } = await supabase.rpc("register_push_token", {
    p_token: token,
    p_provider: provider,
    p_platform: Platform.OS,
    p_device_id: deviceId,
  });
  if (error) {
    console.warn("Push token registration failed:", error.message);
    return false;
  }
  // Persist last registered token so sign-out can unregister even when
  // Firebase token retrieval fails offline.
  await setLocalValue("lastPushToken", token).catch(() => undefined);
  await setLocalValue("lastPushProvider", provider).catch(() => undefined);
  return true;
}

/**
 * Fetch the native FCM/APNs token and register it with Supabase. Called on
 * sign-in, launch, foreground resume, and token rotation. Skips silently when
 * notification permission has not been granted yet.
 */
export async function syncDevicePushToken(): Promise<boolean> {
  try {
    const userId = await getCurrentUserId();
    if (!userId) return false;

    const permissions = await Notifications.getPermissionsAsync();
    const granted =
      permissions.granted ||
      permissions.ios?.status === (Notifications as any).IosAuthorizationStatus?.PROVISIONAL;
    if (!granted) return false;

    // Android 13+ requires a channel before the token/permission flow.
    await ensurePushNotificationChannels();
    const token = await Notifications.getDevicePushTokenAsync();
    const value = typeof token.data === "string" ? token.data : String(token.data ?? "");
    if (!value) return false;
    return await registerTokenValue(value, providerForPlatform());
  } catch (e) {
    // No Firebase config / permission revoked / offline — non-fatal on launch.
    console.warn("Push token sync unavailable:", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Remove this device token for the current user before signing out. */
export async function unregisterDevicePushToken(): Promise<void> {
  try {
    const userId = await getCurrentUserId();
    if (!userId) return;

    // Prefer the token we last registered; fetching from FCM can fail offline.
    let value = (await getLocalValue("lastPushToken")) ?? "";
    if (!value) {
      try {
        const token = await Notifications.getDevicePushTokenAsync();
        value = typeof token.data === "string" ? token.data : String(token.data ?? "");
      } catch {
        value = "";
      }
    }
    if (!value) return;

    const { error } = await supabase.rpc("unregister_push_token", { p_token: value });
    if (!error) {
      await setLocalValue("lastPushToken", null).catch(() => undefined);
      await setLocalValue("lastPushProvider", null).catch(() => undefined);
    }
  } catch {
    // Best-effort on sign-out; register_push_token reassigns ownership on the
    // next sign-in anyway.
  }
}

/** Listener helper for Notifications.addPushTokenListener. */
export function handlePushTokenRotation(token: { data?: unknown }): void {
  const value = typeof token?.data === "string" ? token.data : String(token?.data ?? "");
  if (value) void registerTokenValue(value, providerForPlatform());
}
