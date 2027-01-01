import { ScrollView, StyleSheet, View } from "react-native";
import React, { useCallback } from "react";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandMark } from "@/features/auth/components/BrandMark";
import { OnboardingProgress } from "@/features/auth/components/OnboardingProgress";
import { AnimatedHeightView } from "@/shared/components";
import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import { glassSheet } from "@/shared/theme/glass";

import { usePermissionStore } from "../store/permissionStore";
import { PermissionStepper } from "./PermissionStepper";

type PermissionSetupProps = {
  /** Whether the setup flow is currently visible. */
  visible: boolean;
  /** Called when the user finishes (or skips) the entire flow. */
  onFinish: () => void;
  /** If true, the flow only runs when setup hasn't been done before. */
  once?: boolean;
};

const BRAND_PURPLE = "#240047";

/**
 * Fallback first-run permission screen for users who reach the map without
 * going through the onboarding stepper (invite links, restored sessions, or
 * upgrading from a build without the permissions step). It mirrors the final
 * onboarding step visually instead of opening a modal over the map.
 */
export function PermissionSetup({
  visible,
  onFinish,
  once = true,
}: PermissionSetupProps) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotionEnabled();
  const setupDone = usePermissionStore((s) => s.setupDone);

  const handleFinish = useCallback(() => {
    onFinish();
  }, [onFinish]);

  if (!visible || (once && setupDone)) return null;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.contentInner}>
          <View
            style={[
              styles.brandArea,
              { paddingTop: Math.max(insets.top, 24) + 8 },
            ]}
          >
            <BrandMark compact onDark />
          </View>
          <View style={glassSheet()}>
            <AnimatedHeightView contentStyle={styles.sheetContent}>
              <OnboardingProgress activeIndex={3} reduceMotion={reduceMotion} />
              <PermissionStepper
                reduceMotion={reduceMotion}
                onFinish={handleFinish}
              />
            </AnimatedHeightView>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: BRAND_PURPLE,
  },
  scrollContent: {
    flexGrow: 1,
  },
  contentInner: {
    flex: 1,
    width: "100%",
  },
  brandArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 16,
  },
  sheetContent: {
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 32,
    gap: 16,
  },
});
