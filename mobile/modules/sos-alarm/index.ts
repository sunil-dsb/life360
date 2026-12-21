import { requireOptionalNativeModule } from "expo-modules-core";

type SosAlarmNativeModule = {
  stopAlarm(): void;
  isDndAccessGranted(): boolean;
  openDndAccessSettings(): boolean;
};

const SosAlarm = requireOptionalNativeModule<SosAlarmNativeModule>("SosAlarm");

export function stopSosAlarm(): void {
  try {
    SosAlarm?.stopAlarm();
  } catch {
    // Native alarm module is only available on Android.
  }
}

export function isSosDndAccessGranted(): boolean {
  try {
    return SosAlarm?.isDndAccessGranted() === true;
  } catch {
    return false;
  }
}

export function openSosDndAccessSettings(): boolean {
  try {
    return SosAlarm?.openDndAccessSettings() === true;
  } catch {
    return false;
  }
}
