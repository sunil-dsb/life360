import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Linking, View } from "react-native";
import { useCallback, useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import * as Notifications from "expo-notifications";

import BootSplash from "@/features/auth/components/BootSplash";
import { GlobalDialog } from "@/shared/components";
import { ConnectionBanner } from "@/shared/components/ConnectionBanner";
import { useConnectionMonitor } from "@/shared/hooks/useConnectionMonitor";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useInviteStore } from "@/features/circles/store/inviteStore";
import { usePermissionStore } from "@/features/permissions/store/permissionStore";

// Register background location task at app level so defineTask executes
import "@/features/locations/tasks/backgroundLocation";

import * as SplashScreen from "expo-splash-screen";

// Keep the native splash on screen until our JS BootSplash has laid out,
// so there is never a frame where the window background shows through.
// Calling this at module scope runs it as early as the module is evaluated,
// before the first commit , which is what stops expo-splash-screen from
// auto-hiding on the CONTENT_APPEARED marker while the bundle is still loading.
void SplashScreen.preventAutoHideAsync();

// Handle notification taps (deep links) while the app is running.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const mapReady = useAuthStore((s) => s.mapReady);
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);
  const refreshPermissions = usePermissionStore((s) => s.refresh);

  useConnectionMonitor();

  const [bootReady, setBootReady] = useState(false);

  // Bounded fallback so a silent map-style load failure can't keep the boot
  // splash on screen forever: release BootSplash after BOOT_FALLBACK_MS even
  // if markMapReady() never fires.
  const BOOT_FALLBACK_MS = 4000;
  const [bootFallback, setBootFallback] = useState(false);

  useEffect(() => {
    if (bootReady || mapReady) return;
    const t = setTimeout(() => setBootFallback(true), BOOT_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [bootReady, mapReady]);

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

  // Read current permission state once on boot so the reminder banner can
  // decide whether to show.
  useEffect(() => {
    (async () => {
      await refreshPermissions();
    })();
  }, [refreshPermissions]);

  // Handle notification taps while app is foregrounded.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const url = response.notification.request.content.data?.url;
        if (typeof url === "string") {
          Linking.openURL(url).catch(() => undefined);
        }
      }
    );
    return () => sub.remove();
  }, []);

  // Release the native splash only once BootSplash is visible underneath it,
  // so the handoff is purple → purple with no gap.
  useEffect(() => {
    if (bootReady) {
      void SplashScreen.hideAsync();
    }
  }, [bootReady]);

  // `true` when boot is genuinely done: auth resolved and, for signed-in users,
  // the map has warmed up (or the boot fallback has elapsed so a silent map
  // style-load failure can't hang boot forever).
  const isReady = status === "ready" && (!hasCompletedOnboarding || mapReady || bootFallback);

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
            options={{ headerShown: false }}
          />
          <Stack.Screen name="places" options={{ headerShown: false }} />
          <Stack.Screen
            name="circle-settings"
            options={{ headerTitle: "Circle Settings" }}
          />
          <Stack.Screen
            name="create-circle"
            options={{ headerTitle: "Create a Circle" }}
          />
          <Stack.Screen
            name="settings"
            options={{ headerTitle: "Settings" }}
          />
          <Stack.Screen
            name="edit-profile"
            options={{ headerTitle: "Edit Profile" }}
          />
          <Stack.Screen
            name="devices"
            options={{ headerTitle: "Signed-in Devices" }}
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
