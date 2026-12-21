import { View } from "react-native";
import React, { useCallback } from "react";

import { usePermissionStore } from "../store/permissionStore";
import {
  getBackgroundLocationStatus,
  getDndAccessStatus,
  getForegroundLocationStatus,
  getNotificationStatus,
  isBatteryOptimizationExempt,
  openBatteryOptimizationSettings,
  openDndAccessSettings,
  requestBackgroundLocation,
  requestBackgroundLocationOrSettings,
  requestBatteryOptimizationExemption,
  requestDndAccessViaSettings,
  requestForegroundLocation,
  requestForegroundLocationOrSettings,
  requestNotifications,
  requestNotificationsOrSettings,
} from "../services/permissions";
import {
  PermissionRationaleSheet,
  type PermissionOutcome,
  type Step,
} from "./PermissionRationaleSheet";

type PermissionSetupProps = {
  /** Whether the setup flow is currently visible. */
  visible: boolean;
  /** Called when the user finishes (or skips) the entire flow. */
  onFinish: () => void;
  /** If true, the flow only runs when setup hasn't been done before. */
  once?: boolean;
};

function outcomeFromResponse(res: {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
}): PermissionOutcome {
  return {
    granted: res.granted ?? res.status === "granted",
    canAskAgain: res.canAskAgain ?? true,
  };
}

/**
 * Manages the first-run permission rationale flow. Shows each permission
 * step with an explanation, then requests the OS permission. Steps can be
 * skipped. When finished, marks setup as done in the store.
 */
export function PermissionSetup({
  visible,
  onFinish,
  once = true,
}: PermissionSetupProps) {
  const { setupDone, markSetupDone, setShowReminder } = usePermissionStore();

  const handleAllow = useCallback(async (step: Step): Promise<PermissionOutcome> => {
    switch (step) {
      case "locationForeground": {
        return outcomeFromResponse(await requestForegroundLocation());
      }
      case "locationBackground": {
        return outcomeFromResponse(await requestBackgroundLocation());
      }
      case "notifications": {
        return outcomeFromResponse(await requestNotifications());
      }
      case "batteryOptimization": {
        const granted = await requestBatteryOptimizationExemption();
        return { granted, canAskAgain: true };
      }
      case "dndAccess": {
        return await requestDndAccessViaSettings();
      }
      default: {
        return { granted: true, canAskAgain: true };
      }
    }
  }, []);

  const handleOpenSettings = useCallback(async (step: Step) => {
    if (step === "batteryOptimization") {
      await openBatteryOptimizationSettings();
    } else if (step === "dndAccess") {
      await openDndAccessSettings();
    } else if (step === "notifications") {
      await requestNotificationsOrSettings();
    } else if (step === "locationBackground") {
      await requestBackgroundLocationOrSettings();
    } else {
      await requestForegroundLocationOrSettings();
    }
  }, []);

  const handleCheck = useCallback(async (step: Step): Promise<PermissionOutcome> => {
    switch (step) {
      case "locationForeground": {
        return outcomeFromResponse(await getForegroundLocationStatus());
      }
      case "locationBackground": {
        return outcomeFromResponse(await getBackgroundLocationStatus());
      }
      case "notifications": {
        return outcomeFromResponse(await getNotificationStatus());
      }
      case "batteryOptimization": {
        return {
          granted: await isBatteryOptimizationExempt(),
          canAskAgain: true,
        };
      }
      case "dndAccess": {
        return {
          granted: (await getDndAccessStatus()).granted,
          canAskAgain: true,
        };
      }
      default: {
        return { granted: true, canAskAgain: true };
      }
    }
  }, []);

  const handleFinish = useCallback(async () => {
    await markSetupDone();
    setShowReminder(true);
    onFinish();
  }, [markSetupDone, setShowReminder, onFinish]);

  if (!visible || (once && setupDone)) return null;

  return (
    <View style={{ flex: 1 }}>
      <PermissionRationaleSheet
        visible={true}
        onClose={() => {
          // Hardware back / modal dismiss: treat as done so we don't loop.
          void handleFinish();
        }}
        onFinish={handleFinish}
        onAllow={handleAllow}
        onOpenSettings={handleOpenSettings}
        onCheck={handleCheck}
        onNotNow={() => {
          // Skip: just advance (handled by sheet internally)
        }}
      />
    </View>
  );
}
