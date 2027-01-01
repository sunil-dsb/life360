import { requireOptionalNativeModule } from "expo-modules-core";

type LocationAlertNativeModule = {
  setLocationAlertsEnabled(enabled: boolean): void;
  dismissLocationServicesNotification(): void;
};

const LocationAlert =
  requireOptionalNativeModule<LocationAlertNativeModule>("LocationAlert");

/**
 * Arm/disarm the native provider-changed receiver that posts the sticky
 * "location services are off" notification when the app process is dead.
 */
export function setLocationAlertsEnabled(enabled: boolean): void {
  try {
    LocationAlert?.setLocationAlertsEnabled(enabled);
  } catch {
    // Native module is Android-only and absent in Expo Go / on iOS.
  }
}

export function dismissLocationServicesNotification(): void {
  try {
    LocationAlert?.dismissLocationServicesNotification();
  } catch {
    // Native module is Android-only and absent in Expo Go / on iOS.
  }
}
