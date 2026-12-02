import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Text, View } from "react-native";
import { useEffect, useState } from "react";

import { getDeviceId, getDisplayName } from "@/lib/db";

// Register background location task at app level so defineTask executes
import "@/features/locations/tasks/backgroundLocation";

export default function RootLayout() {
  const [isLoading, setIsLoading] = useState(true);
  const [showOnboarding, setShowOnboarding] = useState(true);

  useEffect(() => {
    async function checkOnboarding() {
      try {
        const [deviceId, displayName] = await Promise.all([
          getDeviceId(),
          getDisplayName(),
        ]);
        if (deviceId && displayName) {
          setShowOnboarding(false);
        }
      } catch (e) {
        console.warn("Onboarding check failed:", e instanceof Error ? e.message : e);
      } finally {
        setIsLoading(false);
      }
    }
    checkOnboarding();
  }, []);

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <StatusBar style="auto" />
        <Text>Loading...</Text>
      </View>
    );
  }

  return (
    <Stack>
      {showOnboarding ? (
        <Stack.Screen name="index" options={{ headerShown: false }} />
      ) : (
        <Stack.Screen name="map" options={{ headerTitle: "Map" }} />
      )}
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
  );
}
