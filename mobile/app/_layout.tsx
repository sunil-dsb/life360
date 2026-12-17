import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { useCallback, useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import BootSplash from "@/features/auth/components/BootSplash";
import { GlobalDialog } from "@/shared/components";
import { ConnectionBanner } from "@/shared/components/ConnectionBanner";
import { useConnectionMonitor } from "@/shared/hooks/useConnectionMonitor";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useInviteStore } from "@/features/circles/store/inviteStore";

// Register background location task at app level so defineTask executes
import "@/features/locations/tasks/backgroundLocation";

import * as SplashScreen from "expo-splash-screen";

// Keep the native splash on screen until our JS BootSplash has laid out,
// so there is never a frame where the window background shows through.
// Calling this at module scope runs it as early as the module is evaluated,
// before the first commit , which is what stops expo-splash-screen from
// auto-hiding on the CONTENT_APPEARED marker while the bundle is still loading.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const mapReady = useAuthStore((s) => s.mapReady);
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);

  useConnectionMonitor();

  const [bootReady, setBootReady] = useState(false);

  const onBootLayout = useCallback(() => {
    setBootReady(true);
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Restore any invite token captured before sign-in (see inviteStore).
  useEffect(() => {
    void useInviteStore.getState().hydrate();
  }, []);

  // Release the native splash only once BootSplash is visible underneath it,
  // so the handoff is purple → purple with no gap.
  useEffect(() => {
    if (bootReady) {
      void SplashScreen.hideAsync();
    }
  }, [bootReady]);

  // `true` when boot is genuinely done: auth resolved and, for signed-in users,
  // the map has warmed up. BootSplash stays on screen (with a %) until then.
  const isReady = status === "ready" && (!hasCompletedOnboarding || mapReady);

  const showBoot = !bootReady || !isReady;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: "#240047" }}>
      <View style={{ flex: 1 }}>
        <StatusBar style="dark" />
        <ConnectionBanner />
        <GlobalDialog />
        <Stack>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="map" options={{ headerShown: false }} />
          <Stack.Screen
            name="member/[userId]"
            options={{ headerTitle: "Member History" }}
          />
          <Stack.Screen name="places" options={{ headerShown: false }} />
          <Stack.Screen
            name="circle-settings"
            options={{ headerTitle: "Circle Settings" }}
          />
          <Stack.Screen
            name="join-circle"
            options={{ headerTitle: "Join a Circle" }}
          />
          <Stack.Screen
            name="join/[token]"
            options={{ headerTitle: "Join a Circle" }}
          />
          <Stack.Screen
            name="scan-qr"
            options={{ headerShown: false }}
          />
        </Stack>
        {showBoot && (
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
            <BootSplash onFinish={() => {}} onLayout={onBootLayout} isReady={isReady} />
          </View>
        )}
      </View>
    </GestureHandlerRootView>
  );
}
