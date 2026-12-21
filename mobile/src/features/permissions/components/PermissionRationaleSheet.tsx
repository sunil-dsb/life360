import { AppState, Modal, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassButton } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

import {
  isDndAccessRequired,
  openPermissionSettings,
  requestBackgroundLocationOrSettings,
  requestForegroundLocationOrSettings,
  requestNotificationsOrSettings,
} from "../services/permissions";

export type Step =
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

type PermissionRationaleSheetProps = {
  visible: boolean;
  onClose: () => void;
  onFinish: () => void;
  /** Called when the user taps Allow / Try again on a step. */
  onAllow?: (step: Step) => Promise<PermissionOutcome | void>;
  /** Called when the user taps Not now on a step. Receives the step key. */
  onNotNow?: (step: Step) => void;
  /** Open system Settings for a step (denied + cannot ask again). */
  onOpenSettings?: (step: Step) => Promise<void> | void;
  /** Re-read the current status for a step (e.g. after returning from Settings). */
  onCheck?: (step: Step) => Promise<PermissionOutcome | void>;
};

type StepIcon = Record<Step, string>;

/**
 * First-run permission rationale flow. Explains each permission before asking
 * the OS. Shown once after onboarding; each step can be skipped without
 * blocking the app. Denying the OS prompt keeps the user on the step and
 * shows an explanation with Try again / Open Settings instead of silently
 * advancing.
 */
export function PermissionRationaleSheet({
  visible,
  onClose,
  onFinish,
  onAllow,
  onNotNow,
  onOpenSettings,
  onCheck,
}: PermissionRationaleSheetProps) {
  const [step, setStep] = useState<Step>("locationForeground");
  const [denied, setDenied] = useState<{ step: Step; canAskAgain: boolean } | null>(null);
  const waitingForSettingsRef = useRef(false);

  const steps: Step[] = useMemo(
    () => [
      "locationForeground",
      "locationBackground",
      "notifications",
      ...((Platform.OS === "android"
        ? isDndAccessRequired()
          ? ["batteryOptimization", "dndAccess"]
          : ["batteryOptimization"]
        : []) as Step[]),
      "done",
    ],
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

  const handleAllow = useCallback(async () => {
    if (isLast) {
      onFinish();
      return;
    }
    const outcome = await onAllow?.(step);
    if (outcome && !outcome.granted) {
      setDenied({ step, canAskAgain: outcome.canAskAgain });
      return;
    }
    advance();
  }, [isLast, step, onAllow, onFinish, advance]);

  const handleNotNow = useCallback(async () => {
    if (isLast) {
      onFinish();
      return;
    }
    onNotNow?.(step);
    advance();
  }, [isLast, step, onNotNow, onFinish, advance]);

  const handleDeniedPrimary = useCallback(async () => {
    if (!denied) return;
    if (denied.canAskAgain) {
      const outcome = await onAllow?.(denied.step);
      if (outcome && !outcome.granted) {
        setDenied({ step: denied.step, canAskAgain: outcome.canAskAgain });
        return;
      }
      advance();
      return;
    }
    // Cannot re-prompt: send the user to system Settings and re-check on return.
    waitingForSettingsRef.current = true;
    if (onOpenSettings) {
      await onOpenSettings(denied.step);
    } else if (denied.step === "notifications") {
      await requestNotificationsOrSettings();
    } else if (denied.step === "locationBackground") {
      await requestBackgroundLocationOrSettings();
    } else if (denied.step === "locationForeground") {
      await requestForegroundLocationOrSettings();
    } else {
      await openPermissionSettings();
    }
  }, [denied, onAllow, onOpenSettings, advance]);

  // After returning from system Settings, re-check the permission and advance
  // automatically if the user granted it there.
  useEffect(() => {
    if (!denied) return undefined;
    const sub = AppState.addEventListener("change", async (nextState) => {
      if (nextState !== "active") return;
      if (!waitingForSettingsRef.current) return;
      waitingForSettingsRef.current = false;
      const outcome = await onCheck?.(denied.step);
      if (outcome && outcome.granted) {
        advance();
      } else if (outcome) {
        setDenied({ step: denied.step, canAskAgain: outcome.canAskAgain });
      }
    });
    return () => sub.remove();
  }, [denied, onCheck, advance]);

  if (!visible) return null;

  const iconMap: StepIcon = {
    locationForeground: "location-outline",
    locationBackground: "location-outline",
    notifications: "notifications-outline",
    batteryOptimization: "battery-charging-outline",
    dndAccess: "notifications-outline",
    done: "checkmark-circle-outline",
  };

  const primaryLabel = isDenied
    ? denied.canAskAgain
      ? "Try again"
      : "Open Settings"
    : isLast
      ? "Finish setup"
      : config.allowLabel;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: SCREEN_BACKGROUND }]}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.header}>
              <View style={styles.iconChip}>
                <Ionicons
                  name={
                    (isDenied
                      ? "alert-circle-outline"
                      : (iconMap[step] ?? "information-circle-outline")) as any
                  }
                  size={24}
                  color={GLASS_PURPLE}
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
                      name={"checkmark-circle-outline" as any}
                      size={16}
                      color={GLASS_PURPLE}
                    />
                    <Text style={styles.bulletText}>{b}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            <View style={styles.buttonColumn}>
              <GlassButton
                variant="primary"
                onPress={() => void (isDenied ? handleDeniedPrimary() : handleAllow())}
                accessibilityLabel={primaryLabel}
              >
                {primaryLabel}
              </GlassButton>
              {!isLast ? (
                <GlassButton
                  variant="secondary"
                  onPress={() => void handleNotNow()}
                  accessibilityLabel={`Skip ${config.title}`}
                >
                  Not now
                </GlassButton>
              ) : null}
            </View>
            <Text style={styles.progress}>
              {displayStep} of {totalRealSteps}
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function stepConfig(step: Step) {
  switch (step) {
    case "locationForeground":
      return {
        icon: "location-outline",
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
        icon: "location-outline",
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
        icon: "notifications-outline",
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
        icon: "battery-charging-outline",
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
        icon: "notifications-outline",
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
        icon: "checkmark-circle-outline",
        title: "All set",
        body:
          "You can change any of these settings anytime in Circle Settings or your device Settings.",
        bullets: [],
        allowLabel: "Finish",
      };
    default:
      return {
        icon: "information-circle-outline",
        title: "Permission",
        body: "",
        bullets: [],
        allowLabel: "Continue",
      };
  }
}

function denialConfig(step: Step) {
  switch (step) {
    case "locationForeground":
      return {
        icon: "location-outline",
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
        icon: "location-outline",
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
        icon: "notifications-outline",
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
        icon: "battery-charging-outline",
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
        icon: "notifications-off-outline",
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
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "88%",
    borderRadius: 24,
    padding: 24,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  iconChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
    color: GLASS_INK,
    flex: 1,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    marginBottom: 16,
  },
  bulletRows: {
    gap: 10,
    marginBottom: 24,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: GLASS_INK,
  },
  buttonColumn: {
    gap: 12,
    marginTop: 8,
  },
  progress: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 12,
  },
});
