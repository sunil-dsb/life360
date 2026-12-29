import * as Application from "expo-application";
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
  getSharingPaused,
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
 * app and resolve with whether the app is exempt once the dialog closes.
 * Requires the REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission declared in
 * app.json. Falls back to the system battery optimization list when the direct
 * dialog cannot be opened on this device.
 */
export async function requestBatteryOptimizationExemption(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    const pkg = getCurrentAppPackageName();
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
      { data: `package:${pkg}` }
    );
  } catch {
    await openBatteryOptimizationSettings();
  }
  return isBatteryOptimizationExempt();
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
 * Open this app's system Settings page (last-resort fallback when a more
 * specific permission page cannot be opened).
 */
export async function openAppSettings(): Promise<void> {
  try {
    // iOS: app Settings page; Android: ACTION_APPLICATION_DETAILS_SETTINGS
    // for this package. (IntentLauncher.openApplication only launches the
    // app itself, not its settings screen.)
    await Linking.openSettings();
  } catch {
    if (Platform.OS === "android") {
      try {
        await IntentLauncher.startActivityAsync(
          IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS,
          { data: `package:${getCurrentAppPackageName()}` }
        );
      } catch {
        // Non-fatal
      }
    }
  }
}

/**
 * Open the system screen where this app's permissions can be changed
 * (Location, and "Allow all the time" for background location).
 * On Xiaomi MIUI/HyperOS this is SafeCordon's app-permission editor page directly;
 * stock Android has no public app-specific permission page, so it falls back
 * to the App info page.
 */
export async function openPermissionSettings(): Promise<void> {
  if (Platform.OS !== "android") {
    await Linking.openSettings().catch(() => undefined);
    return;
  }
  const pkg = getCurrentAppPackageName();
  const extra: Record<string, string> = {
    extra_pkgname: pkg,
    package_name: pkg,
    extra_package_name: pkg,
  };

  // Launch directly through IntentLauncher.startActivityAsync
  // (startActivityForResult) instead of Linking.sendIntent: sendIntent
  // pre-checks intent.resolveActivity(), which on Android 11+ returns null for
  // non-visible packages like com.miui.securitycenter unless <queries> declares
  // them, so it wrongly fell back to the App info page.
  const miuiClasses = [
    "com.miui.permcenter.permissions.PermissionsEditorActivity",
    "com.miui.permcenter.permissions.AppPermissionsEditorActivity",
  ];
  for (const className of miuiClasses) {
    try {
      await IntentLauncher.startActivityAsync("miui.intent.action.APP_PERM_EDITOR", {
        packageName: "com.miui.securitycenter",
        className,
        extra,
      });
      return;
    } catch {
      // Try the next MIUI activity / implicit action.
    }
  }

  try {
    await IntentLauncher.startActivityAsync("miui.intent.action.APP_PERM_EDITOR", {
      category: "android.intent.category.DEFAULT",
      extra,
    });
    return;
  } catch {
    // Not a MIUI/HyperOS device or the permission editor is unavailable.
  }

  await openAppSettings();
}

/**
 * Open this app's system notification settings page (allow notifications and
 * channels), falling back to the App info page.
 */
export async function openNotificationSettings(): Promise<void> {
  if (Platform.OS !== "android") {
    await Linking.openSettings().catch(() => undefined);
    return;
  }
  if (Number(Platform.Version) >= 26) {
    try {
      await IntentLauncher.startActivityAsync(
        IntentLauncher.ActivityAction.APP_NOTIFICATION_SETTINGS,
        {
          extra: {
            "android.provider.extra.APP_PACKAGE": getCurrentAppPackageName(),
          },
        }
      );
      return;
    } catch {
      // Fall through to the App info page.
    }
  }
  await openAppSettings();
}

type RuntimePermissionOutcome = {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
};

/**
 * Ask for a runtime permission again. On Android 17+ this re-opens the OS
 * permission page for the app (e.g. "Location permission" with "Allow all
 * the time") even after a previous denial. Older Android returns denied
 * immediately with no UI, so fall back to the matching settings page.
 */
async function requestOrOpenSettings(
  request: () => Promise<RuntimePermissionOutcome>,
  fallback: () => Promise<void>
): Promise<RuntimePermissionOutcome | null> {
  if (Platform.OS !== "android") {
    await fallback();
    return null;
  }
  const startedAt = Date.now();
  let leftApp = AppState.currentState !== "active";
  const sub = AppState.addEventListener("change", (next) => {
    if (next !== "active") leftApp = true;
  });
  let outcome: RuntimePermissionOutcome | null = null;
  try {
    outcome = await request();
  } catch {
    outcome = null;
  } finally {
    sub.remove();
  }
  if (outcome && (outcome.granted ?? outcome.status === "granted")) {
    return outcome;
  }
  const showedSystemUi = leftApp || Date.now() - startedAt >= 800;
  if (!showedSystemUi) {
    await fallback();
  }
  return outcome;
}

/** Permanently denied foreground location: re-open permission page or Settings. */
export async function requestForegroundLocationOrSettings() {
  return requestOrOpenSettings(
    requestForegroundLocation,
    openPermissionSettings
  );
}

/** Permanently denied background location: re-open permission page or Settings. */
export async function requestBackgroundLocationOrSettings() {
  return requestOrOpenSettings(
    requestBackgroundLocation,
    openPermissionSettings
  );
}

/** Permanently denied notifications: re-open permission page or Settings. */
export async function requestNotificationsOrSettings() {
  return requestOrOpenSettings(requestNotifications, openNotificationSettings);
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
  if (Application.applicationId) {
    return Application.applicationId;
  }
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
 * Dedicated channel for location-blocked sticky alerts at DEFAULT importance
 * so they sit in the regular shade section (like Life360's) instead of
 * Silent. A new channel id is required: Android channels are immutable once
 * created, so raising the existing LOW "permission-reminders" channel would
 * be ignored on devices that already have it. Silent (no sound) by design.
 */
async function ensureLocationBlockedChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync("location-alerts", {
      name: "Location alerts",
      importance: (Notifications as any).AndroidImportance?.DEFAULT ?? 3,
      sound: null,
    } as any);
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
        body: `${missingCount} permission(s) are off: location, notifications, battery, or SOS alarm access.`,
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

export type LocationBlockedReason = "services" | "permission" | "background";

/**
 * One sticky shade notification per blocking reason, modelled on Life360's
 * "location services are off" alert. The identifier doubles as the Android
 * notification tag Expo posts with (id=0), so the native location-alert
 * receiver can post/cancel the "services" entry with the same identity.
 */
const LOCATION_BLOCKED_NOTIFICATIONS: Record<
  LocationBlockedReason,
  { identifier: string; body: string }
> = {
  services: {
    identifier: "location-blocked-services",
    body: "You've turned off location services, which has disabled SafeCordon. Turn location services on to reconnect.",
  },
  permission: {
    identifier: "location-blocked-permission",
    body: "You've turned off location permission for SafeCordon. Turn it on in Settings so SafeCordon can show you on the map.",
  },
  background: {
    identifier: "location-blocked-background",
    body: "Background location is off for SafeCordon. Turn on “Allow all the time” so your circle stays updated while the app is closed.",
  },
};

export async function postLocationBlockedNotification(
  reason: LocationBlockedReason
): Promise<void> {
  if (Platform.OS !== "android") return;
  // An intentional in-app pause must not nag with a "turn location on" alert.
  const paused = await getSharingPaused().catch(() => false);
  if (paused) {
    await cancelLocationBlockedNotification(reason);
    return;
  }
  await ensureLocationBlockedChannel();
  const { identifier, body } = LOCATION_BLOCKED_NOTIFICATIONS[reason];
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "SafeCordon",
        body,
        sound: false,
        sticky: true,
        data: { reason },
      },
      trigger: { channelId: "location-alerts" },
      identifier,
    });
  } catch {
    // Non-fatal: the blocking modal remains the in-app source of truth.
  }
}

export async function cancelLocationBlockedNotification(
  reason?: LocationBlockedReason
): Promise<void> {
  const reasons = reason
    ? [reason]
    : (Object.keys(LOCATION_BLOCKED_NOTIFICATIONS) as LocationBlockedReason[]);
  await Promise.allSettled(
    reasons.map(async (entry) => {
      const { identifier } = LOCATION_BLOCKED_NOTIFICATIONS[entry];
      // Scheduled-cancel alone does not remove an already-posted shade
      // entry, so dismiss it as well.
      await Notifications.cancelScheduledNotificationAsync(identifier).catch(
        () => undefined
      );
      await Notifications.dismissNotificationAsync(identifier).catch(
        () => undefined
      );
    })
  );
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
