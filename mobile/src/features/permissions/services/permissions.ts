import * as Battery from "expo-battery";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import {
  ensurePushNotificationChannels,
  syncDevicePushToken,
} from "@/features/notifications/services/pushTokens";
import * as IntentLauncher from "expo-intent-launcher";
import { AppState, Linking, Platform } from "react-native";

import {
  isSosDndAccessGranted,
  openSosDndAccessSettings,
} from "@/features/notifications/services/sosAlarm";

import {
  getBatteryPrompted,
  getNotificationsPrompted,
  getPermissionSetupDone,
  setBatteryPrompted,
  setNotificationsPrompted,
  setPermissionSetupDone,
} from "@/lib/db";

export {
  getBatteryPrompted,
  getNotificationsPrompted,
  getPermissionSetupDone,
  setBatteryPrompted,
  setNotificationsPrompted,
  setPermissionSetupDone,
};

/**
 * Android: request the system battery-optimization exemption dialog for this
 * app. Requires the REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission declared
 * in app.json.
 */
export async function requestBatteryOptimizationExemption(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    const pkg = getCurrentAppPackageName();
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
      { data: `package:${pkg}` }
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Android: check whether the app is exempt from battery optimizations.
 * Reads the real OS state via expo-battery (no custom native module needed).
 */
export async function isBatteryOptimizationExempt(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    return !(await Battery.isBatteryOptimizationEnabledAsync());
  } catch {
    return false;
  }
}

/**
 * Android: open the battery optimization settings list (fallback when the
 * direct exemption dialog is unavailable).
 */
export async function openBatteryOptimizationSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Foreground location ("While using the app").
 */
export async function getForegroundLocationStatus() {
  return Location.getForegroundPermissionsAsync();
}

export async function requestForegroundLocation() {
  return Location.requestForegroundPermissionsAsync();
}

/**
 * Background location ("Always" / "Allow all the time").
 */
export async function getBackgroundLocationStatus() {
  return Location.getBackgroundPermissionsAsync();
}

export async function requestBackgroundLocation() {
  return Location.requestBackgroundPermissionsAsync();
}

/**
 * Notifications. Creates the Android reminder channel first so the prompt can
 * appear on Android 13+.
 */
export async function getNotificationStatus() {
  return Notifications.getPermissionsAsync();
}

export async function requestNotifications() {
  await ensureNotificationChannel();
  await ensurePushNotificationChannels();
  const result = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  });
  if (result.granted) void syncDevicePushToken();
  return result;
}

/**
 * Android: open the app's system Settings page (used when the OS will no
 * longer re-prompt for a permission).
 */
export async function openAppSettings(): Promise<void> {
  if (Platform.OS === "ios") {
    await Linking.openSettings().catch(() => undefined);
    return;
  }
  try {
    await IntentLauncher.openApplication(getCurrentAppPackageName());
  } catch {
    await Linking.openSettings().catch(() => undefined);
  }
}

/**
 * Android: show the system Location Accuracy dialog explicitly.
 * Resolves true when the user accepts, false when they choose "No, thanks"
 * or the prompt cannot be shown.
 */
export async function promptForLocationSettings(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  try {
    await Location.enableNetworkProviderAsync();
    return true;
  } catch {
    return false;
  }
}

/**
 * Open the device's system Location settings page (Device location and
 * Location Accuracy), falling back to app settings when unavailable.
 */
export async function openLocationSettings(): Promise<void> {
  if (Platform.OS === "android") {
    try {
      await IntentLauncher.startActivityAsync(
        IntentLauncher.ActivityAction.LOCATION_SOURCE_SETTINGS
      );
      return;
    } catch {
      // Fall through to app settings.
    }
  }
  await Linking.openSettings().catch(() => undefined);
}

/**
 * Combined state used by the UI.
 */
export type PermissionState = {
  locationForeground: "granted" | "denied" | "undetermined";
  locationBackground: "granted" | "denied" | "undetermined";
  notifications: "granted" | "denied" | "undetermined";
  batteryOptimization: "exempt" | "not-exempt" | "unknown";
  dndAccess: boolean | null;
  locationServicesEnabled: boolean | null;
};

export async function readAllPermissions(): Promise<PermissionState> {
  const [fg, bg, notif] = await Promise.all([
    getForegroundLocationStatus(),
    getBackgroundLocationStatus(),
    getNotificationStatus(),
  ]);

  let battery: PermissionState["batteryOptimization"] = "unknown";
  let dndAccess: boolean | null = null;
  if (Platform.OS === "android") {
    battery = (await isBatteryOptimizationExempt()) ? "exempt" : "not-exempt";
    dndAccess = isDndAccessRequired() ? isSosDndAccessGranted() : true;
  }

  let locationServicesEnabled: boolean | null = null;
  try {
    locationServicesEnabled = await Location.hasServicesEnabledAsync();
  } catch {
    // Ignore
  }

  return {
    locationForeground: mapLocationStatus(fg.status),
    locationBackground: mapLocationStatus(bg.status),
    notifications: mapNotificationStatus(notif.status),
    batteryOptimization: battery,
    dndAccess,
    locationServicesEnabled,
  };
}

/**
 * Android 15+ (API 35+) blocks apps targeting 35+ from turning off global
 * Do Not Disturb. The native alarm still plays through DND modes that allow
 * alarms, so DND access is only required on Android 14 and older.
 */
export function isDndAccessRequired(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) < 35;
}

export async function getDndAccessStatus(): Promise<{
  granted: boolean;
  status: "granted" | "denied";
  canAskAgain: boolean;
}> {
  if (!isDndAccessRequired()) {
    return { granted: true, status: "granted", canAskAgain: true };
  }
  const granted = isSosDndAccessGranted();
  return { granted, status: granted ? "granted" : "denied", canAskAgain: true };
}

export async function openDndAccessSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  openSosDndAccessSettings();
}

/**
 * Opens the system Do Not Disturb access page and resolves when the app
 * returns to foreground, so the setup flow can re-check the grant.
 */
export async function requestDndAccessViaSettings(): Promise<{
  granted: boolean;
  canAskAgain: boolean;
}> {
  if (!isDndAccessRequired()) return { granted: true, canAskAgain: true };
  if (isSosDndAccessGranted()) return { granted: true, canAskAgain: true };
  const opened = openSosDndAccessSettings();
  if (!opened) return { granted: false, canAskAgain: true };

  await new Promise<void>((resolve) => {
    let leftApp = AppState.currentState !== "active";
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        leftApp = true;
      } else if (leftApp) {
        sub.remove();
        resolve();
      }
    });
  });

  return { granted: isSosDndAccessGranted(), canAskAgain: true };
}

function mapLocationStatus(status: string): PermissionState["locationForeground"] {
  switch (status) {
    case "granted":
      return "granted";
    case "denied":
      return "denied";
    default:
      return "undetermined";
  }
}

function mapNotificationStatus(status: string): PermissionState["notifications"] {
  switch (status) {
    case "granted":
      return "granted";
    case "denied":
      return "denied";
    default:
      return "undetermined";
  }
}

function getCurrentAppPackageName(): string {
  const expoConfig = (globalThis as any).__expoConfig as
    | { android?: { package?: string } }
    | undefined;
  return expoConfig?.android?.package || "com.safecordon.app";
}

/**
 * Ensure the Android notification channel used for the sticky reminder
 * notification exists. Safe to call repeatedly.
 */
async function ensureNotificationChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync("permission-reminders", {
      name: "Permission reminders",
      importance: (Notifications as any).AndroidImportance?.LOW ?? 3,
    });
  } catch {
    // Channel may already exist
  }
}

/**
 * Post a sticky local notification when critical permissions are missing.
 * Cancel it when all are granted or the user signs out.
 */
export async function postPermissionReminderNotification(
  missingCount: number
): Promise<void> {
  if (Platform.OS !== "android") return;
  if (missingCount === 0) {
    await cancelPermissionReminderNotification();
    return;
  }
  await ensureNotificationChannel();
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "SafeCordon needs permissions",
        body: `${missingCount} permission(s) are off - location, notifications, battery, or SOS alarm access.`,
        sound: false,
      },
      trigger: null,
      identifier: "permission-reminder",
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Cancel the sticky permission reminder notification.
 */
export async function cancelPermissionReminderNotification(): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync("permission-reminder");
  } catch {
    // Non-fatal
  }
}

/**
 * Returns true if any critical permission is missing.
 */
export function hasMissingCritical(state: PermissionState): boolean {
  return (
    state.locationForeground !== "granted" ||
    state.locationServicesEnabled === false ||
    (state.locationForeground === "granted" &&
      state.locationBackground !== "granted")
  );
}
