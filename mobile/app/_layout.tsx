import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { useEffect } from "react";

import BootSplash from "@/features/auth/components/BootSplash";
import { useAuthStore } from "@/features/auth/store/authStore";

// Register background location task at app level so defineTask executes
import "@/features/locations/tasks/backgroundLocation";

import * as SplashScreen from "expo-splash-screen";

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const mapReady = useAuthStore((s) => s.mapReady);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useEffect(() => {
    void SplashScreen.preventAutoHideAsync();
    void bootstrap();
  }, [bootstrap]);

  // Hide the native splash as soon as bootstrap finishes. Signed-in users keep
  // seeing the JS BootSplash overlay until the map's first frame; signed-out
  // users must see onboarding instead of a permanent native splash.
  useEffect(() => {
    if (status === "ready") {
      void SplashScreen.hideAsync();
    }
  }, [status]);

  const showBoot = status !== "ready" || (isAuthenticated && !mapReady);

  return (
    <View style={{ flex: 1 }}>
      <StatusBar style="dark" />
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="map" options={{ headerShown: false }} />
        <Stack.Screen
          name="member/[deviceId]"
          options={{ headerTitle: "Member History" }}
        />
        <Stack.Screen name="places" options={{ headerTitle: "Places" }} />
        <Stack.Screen
          name="circle-settings"
          options={{ headerTitle: "Circle Settings" }}
        />
      </Stack>
      {showBoot && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
          <BootSplash onFinish={() => {}} />
        </View>
      )}
    </View>
  );
}
