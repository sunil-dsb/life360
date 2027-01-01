import { AppState, Platform, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton, Reveal } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";

import {
  getBackgroundLocationStatus,
  getDndAccessStatus,
  getForegroundLocationStatus,
  getNotificationStatus,
  isBatteryOptimizationExempt,
  isDndAccessRequired,
  openBatteryOptimizationSettings,
  openDndAccessSettings,
  openPermissionSettings,
  requestBackgroundLocation,
  requestBackgroundLocationOrSettings,
  requestBatteryOptimizationExemption,
  requestDndAccessViaSettings,
  requestForegroundLocation,
  requestForegroundLocationOrSettings,
  requestNotifications,
  requestNotificationsOrSettings,
} from "../services/permissions";
import { usePermissionStore } from "../store/permissionStore";

export type PermissionStepKey =
  | "locationForeground"
  | "locationBackground"
  | "notifications"
  | "batteryOptimization"
  | "dndAccess"
  | "done";

/** Result of a permission request / status check for a step. */
export type PermissionOutcome = {
  granted: boolean;
  canAskAgain: boolean;
};

type PermissionStepperProps = {
  /** Called after the final "Finish setup" tap. Setup is already marked done. */
  onFinish: () => void;
  reduceMotion?: boolean;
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
 * Inline first-run permission flow. Lives inside the onboarding stepper (and
 * as the fallback shell on the map for invite/deep-link users) instead of a
 * separate modal. Each permission can be skipped without blocking the app.
 * Denying an OS prompt keeps the user on the step with Try again / Open
 * Settings instead of silently advancing.
 */
export function PermissionStepper({
  onFinish,
  reduceMotion = false,
}: PermissionStepperProps) {
  const markSetupDone = usePermissionStore((s) => s.markSetupDone);
  const setShowReminder = usePermissionStore((s) => s.setShowReminder);

  const [step, setStep] = useState<PermissionStepKey>("locationForeground");
  const [denied, setDenied] = useState<{
    step: PermissionStepKey;
    canAskAgain: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const waitingForSettingsRef = useRef(false);

  const steps = useMemo(
    () =>
      [
        "locationForeground",
        "locationBackground",
        "notifications",
        ...((Platform.OS === "android"
          ? isDndAccessRequired()
            ? ["batteryOptimization", "dndAccess"]
            : ["batteryOptimization"]
          : []) as PermissionStepKey[]),
        "done",
      ] as PermissionStepKey[],
    []
  );
  const currentIndex = steps.indexOf(step);
  const isLast = currentIndex === steps.length - 1;
  const totalRealSteps = steps.length - 1;
  const displayStep = Math.min(currentIndex + 1, totalRealSteps);

  const isDenied = denied !== null && denied.step === step;
  const config = isDenied ? denialConfig(step) : stepConfig(step);

  const advance = useCallback(() => {
    setDenied(null);
    if (isLast) {
      onFinish();
      return;
    }
    setStep(steps[currentIndex + 1]);
  }, [isLast, currentIndex, steps, onFinish]);

  const requestPermission = useCallback(
    async (target: PermissionStepKey): Promise<PermissionOutcome> => {
      switch (target) {
        case "locationForeground":
          return outcomeFromResponse(await requestForegroundLocation());
        case "locationBackground":
          return outcomeFromResponse(await requestBackgroundLocation());
        case "notifications":
          return outcomeFromResponse(await requestNotifications());
        case "batteryOptimization": {
          const granted = await requestBatteryOptimizationExemption();
          return { granted, canAskAgain: true };
        }
        case "dndAccess":
          return await requestDndAccessViaSettings();
        default:
          return { granted: true, canAskAgain: true };
      }
    },
    []
  );

  const checkPermission = useCallback(
    async (target: PermissionStepKey): Promise<PermissionOutcome> => {
      switch (target) {
        case "locationForeground":
          return outcomeFromResponse(await getForegroundLocationStatus());
        case "locationBackground":
          return outcomeFromResponse(await getBackgroundLocationStatus());
        case "notifications":
          return outcomeFromResponse(await getNotificationStatus());
        case "batteryOptimization":
          return {
            granted: await isBatteryOptimizationExempt(),
            canAskAgain: true,
          };
        case "dndAccess":
          return {
            granted: (await getDndAccessStatus()).granted,
            canAskAgain: true,
          };
        default:
          return { granted: true, canAskAgain: true };
      }
    },
    []
  );

  const openSettingsFor = useCallback(async (target: PermissionStepKey) => {
    if (target === "batteryOptimization") {
      await openBatteryOptimizationSettings();
    } else if (target === "dndAccess") {
      await openDndAccessSettings();
    } else if (target === "notifications") {
      await requestNotificationsOrSettings();
    } else if (target === "locationBackground") {
      await requestBackgroundLocationOrSettings();
    } else if (target === "locationForeground") {
      await requestForegroundLocationOrSettings();
    } else {
      await openPermissionSettings();
    }
  }, []);

  const handleAllow = useCallback(async () => {
    if (isLast) {
      if (finishing) return;
      setFinishing(true);
      try {
        await markSetupDone();
        setShowReminder(true);
        onFinish();
      } finally {
        setFinishing(false);
      }
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await requestPermission(step);
      if (!outcome.granted) {
        setDenied({ step, canAskAgain: outcome.canAskAgain });
        return;
      }
      advance();
    } finally {
      setBusy(false);
    }
  }, [
    advance,
    busy,
    finishing,
    isLast,
    markSetupDone,
    onFinish,
    requestPermission,
    setShowReminder,
    step,
  ]);

  const handleNotNow = useCallback(() => {
    if (busy || finishing) return;
    if (isLast) {
      void handleAllow();
      return;
    }
    advance();
  }, [advance, busy, finishing, handleAllow, isLast]);

  const handleDeniedPrimary = useCallback(async () => {
    if (!denied || busy) return;
    if (denied.canAskAgain) {
      setBusy(true);
      try {
        const outcome = await requestPermission(denied.step);
        if (!outcome.granted) {
          setDenied({ step: denied.step, canAskAgain: outcome.canAskAgain });
          return;
        }
        advance();
      } finally {
        setBusy(false);
      }
      return;
    }
    // Cannot re-prompt: send the user to system Settings and re-check on return.
    waitingForSettingsRef.current = true;
    await openSettingsFor(denied.step);
  }, [advance, busy, denied, openSettingsFor, requestPermission]);

  // After returning from system Settings, re-check the permission and advance
  // automatically if the user granted it there.
  useEffect(() => {
    if (!denied) return undefined;
    let cancelled = false;
    const sub = AppState.addEventListener("change", async (nextState) => {
      if (nextState !== "active" || cancelled) return;
      if (!waitingForSettingsRef.current) return;
      waitingForSettingsRef.current = false;
      const outcome = await checkPermission(denied.step);
      if (cancelled) return;
      if (outcome.granted) {
        advance();
      } else {
        setDenied({ step: denied.step, canAskAgain: outcome.canAskAgain });
      }
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [advance, checkPermission, denied]);

  const iconMap: Record<PermissionStepKey, keyof typeof Ionicons.glyphMap> = {
    locationForeground: "location-outline",
    locationBackground: "navigate-outline",
    notifications: "notifications-outline",
    batteryOptimization: "battery-charging-outline",
    dndAccess: "volume-high-outline",
    done: "checkmark-circle-outline",
  };

  const primaryLabel = isDenied
    ? denied.canAskAgain
      ? "Try again"
      : "Open Settings"
    : isLast
      ? "Finish setup"
      : config.allowLabel;

  const iconName = isDenied
    ? "alert-circle-outline"
    : iconMap[step] ?? "information-circle-outline";

  return (
    <View style={styles.root}>
      <Reveal
        key={`${step}-${isDenied ? "denied" : "ask"}`}
        reduceMotion={reduceMotion}
        offsetY={8}
        duration={240}
      >
        <View style={styles.content}>
          <Text style={styles.kicker}>
            {isLast ? "Setup complete" : `Permission ${displayStep} of ${totalRealSteps}`}
          </Text>
          <View style={styles.header}>
            <View
              style={[
                styles.iconChip,
                isDenied && styles.iconChipDenied,
              ]}
            >
              <Ionicons
                name={iconName}
                size={24}
                color={isDenied ? GLASS_RED : GLASS_PURPLE}
              />
            </View>
            <Text style={styles.title}>{config.title}</Text>
          </View>
          <Text style={styles.body}>{config.body}</Text>
          {config.bullets.length > 0 ? (
            <View style={styles.bulletRows}>
              {config.bullets.map((b, i) => (
                <View key={i} style={styles.bulletRow}>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={17}
                    color={isDenied ? GLASS_RED : GLASS_PURPLE}
                  />
                  <Text style={styles.bulletText}>{b}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </Reveal>

      <View style={styles.buttonColumn}>
        <GlassButton
          variant="primary"
          height={54}
          radius={999}
          loading={busy || finishing}
          disabled={busy || finishing}
          onPress={() => void (isDenied ? handleDeniedPrimary() : handleAllow())}
          accessibilityLabel={primaryLabel}
        >
          {primaryLabel}
        </GlassButton>
        {!isLast ? (
          <GlassButton
            variant="secondary"
            height={52}
            radius={999}
            disabled={busy || finishing}
            onPress={handleNotNow}
            accessibilityLabel={`Skip ${config.title}`}
          >
            Not now
          </GlassButton>
        ) : null}
      </View>
    </View>
  );
}

function stepConfig(step: PermissionStepKey) {
  switch (step) {
    case "locationForeground":
      return {
        title: "Location access",
        body:
          "SafeCordon shows you and your circle on a live map. We need location access while you use the app so your position can be shared with your circle members.",
        bullets: [
          "See yourself and family members on the map",
          "Share your live location with your circle",
          "You can pause sharing anytime in Circle Settings",
        ],
        allowLabel: "Allow location",
      };
    case "locationBackground":
      return {
        title: "Background location",
        body:
          "Background location keeps your circle updated when the app is closed. It also powers arrival and leave alerts at places like Home or School, and SOS works while you're away from the app.",
        bullets: [
          "Circle sees you on the map between app opens",
          "Get alerts when family arrive at or leave places",
          "SOS alerts work in the background",
          "Pausing sharing stops background updates entirely",
        ],
        allowLabel: "Allow background location",
      };
    case "notifications":
      return {
        title: "Notifications",
        body:
          "Notifications let SafeCordon alert you to SOS signals, place arrivals, and permission reminders. We won't send marketing or spam.",
        bullets: [
          "SOS alerts from circle members",
          "Place arrival and leave notifications",
          "Permission reminders if something is turned off",
        ],
        allowLabel: "Allow notifications",
      };
    case "batteryOptimization":
      return {
        title: "Battery optimization",
        body:
          "Android may restrict SafeCordon's background activity to save battery, which can delay location updates and alerts. Exempting SafeCordon keeps background location reliable.",
        bullets: [
          "More reliable background location updates",
          "Alerts arrive on time even when the device is idle",
          "You can reverse this in device Settings anytime",
        ],
        allowLabel: "Exempt from battery optimization",
      };
    case "dndAccess":
      return {
        title: "SOS alarm access",
        body:
          "During an SOS, SafeCordon needs to ring the alarm even if Do Not Disturb is on. Granting Do Not Disturb access lets the SOS alarm override DND until it is cancelled or dismissed.",
        bullets: [
          "SOS rings while Do Not Disturb is on",
          "Works while the phone is silent or vibrating",
          "DND is restored as soon as the alarm ends",
        ],
        allowLabel: "Allow Do Not Disturb access",
      };
    case "done":
      return {
        title: "All set",
        body:
          "You can change any of these settings anytime in Circle Settings or your device Settings.",
        bullets: [],
        allowLabel: "Finish setup",
      };
    default:
      return {
        title: "Permission",
        body: "",
        bullets: [],
        allowLabel: "Continue",
      };
  }
}

function denialConfig(step: PermissionStepKey) {
  switch (step) {
    case "locationForeground":
      return {
        title: "Location permission is essential",
        body:
          "Without location access, SafeCordon can't show you and your circle on the map, share your live location, or send SOS with your location. Please allow location to use SafeCordon.",
        bullets: [
          "Your position on the live map",
          "Live sharing with your circle",
          "SOS alerts include your location",
        ],
        allowLabel: "Try again",
      };
    case "locationBackground":
      return {
        title: "Background location is important",
        body:
          "Without background location, your circle can't see you when the app is closed, and arrival and leave alerts at places like Home won't work. You can pause sharing anytime in Circle Settings.",
        bullets: [
          "Your circle sees you between app opens",
          "Arrival and leave alerts at places",
          "SOS works while you're away from the app",
        ],
        allowLabel: "Try again",
      };
    case "notifications":
      return {
        title: "Notifications are important",
        body:
          "Without notifications, you won't receive SOS alerts, place arrival and leave alerts, or reminders about permissions that are turned off.",
        bullets: [
          "SOS alerts from circle members",
          "Place arrival and leave alerts",
          "Permission reminders",
        ],
        allowLabel: "Try again",
      };
    case "batteryOptimization":
      return {
        title: "Battery optimization may stop updates",
        body:
          "If battery optimization stays on, Android may pause SafeCordon in the background, delaying location updates and alerts. Exempt SafeCordon from battery optimization to keep updates reliable.",
        bullets: [
          "More reliable background location updates",
          "Alerts arrive on time even when the device is idle",
        ],
        allowLabel: "Try again",
      };
    case "dndAccess":
      return {
        title: "SOS alarm access is off",
        body:
          "Without Do Not Disturb access, SafeCordon can't override DND during an SOS alarm. Open this page and allow SafeCordon so SOS can ring in DND.",
        bullets: [
          "SOS rings while Do Not Disturb is on",
          "Works in silent and vibrate modes",
        ],
        allowLabel: "Try again",
      };
    default:
      return stepConfig(step);
  }
}

const styles = StyleSheet.create({
  root: {
    gap: 20,
  },
  content: {
    gap: 12,
  },
  kicker: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconChip: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  iconChipDenied: {
    backgroundColor: "rgba(239, 68, 68, 0.10)",
  },
  title: {
    fontSize: 23,
    lineHeight: 29,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.3,
    flex: 1,
  },
  body: {
    fontSize: 14,
    lineHeight: 21,
    color: GLASS_INK_MUTED,
  },
  bulletRows: {
    gap: 10,
    marginTop: 2,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK,
  },
  buttonColumn: {
    gap: 10,
  },
});
