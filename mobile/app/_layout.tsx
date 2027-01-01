import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppState, type AppStateStatus, Linking, View } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";

import BootSplash from "@/features/auth/components/BootSplash";
import {
  handleRemoteDeviceRevoked,
  verifyActiveDeviceSession,
} from "@/features/auth/services/remoteSignOut";
import { isDeviceRowRevokedForClient } from "@/features/settings/services/devicePolicy";
import { getOrCreateDeviceKey, getSharingPaused } from "@/lib/db";
import { supabase, syncRealtimeAuth } from "@/lib/supabase";
import { GlobalDialog } from "@/shared/components";
import { ConnectionBanner } from "@/shared/components/ConnectionBanner";
import { TopScrimHeaderBackground } from "@/shared/components/TopScrim";
import { TOP_SCRIM_COLOR } from "@/shared/theme/glass";
import { useConnectionMonitor } from "@/shared/hooks/useConnectionMonitor";
import { MotionProvider } from "@/shared/motion/MotionProvider";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useInviteStore } from "@/features/circles/store/inviteStore";
import { usePermissionStore } from "@/features/permissions/store/permissionStore";
import { useAppBootStore } from "@/shared/store/appBootStore";
import { useConnectionStore } from "@/shared/store/connectionStore";
import {
  ensurePushNotificationChannels,
  handlePushTokenRotation,
  syncDevicePushToken,
} from "@/features/notifications/services/pushTokens";
import { parseMapFocusUrl } from "@/features/notifications/deepLinks";
import { parseMapFocusFromPayload } from "@/features/notifications/notificationRegistry";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import {
  flushPendingHealth,
  reportDeviceHealth,
} from "@/features/locations/tasks/health";
import { flushPendingLocations } from "@/features/locations/services/locationQueue";

// Register background location task at app level so defineTask executes
import "@/features/locations/tasks/backgroundLocation";

import * as SplashScreen from "expo-splash-screen";

function queueMapFocusFromUrl(url: string | null | undefined) {
  const focus = parseMapFocusUrl(url);
  if (focus) {
    useNotificationInboxStore.getState().setPendingMapFocus(focus);
  }
}

// Keep the native splash on screen until our JS BootSplash has laid out,
// so there is never a frame where the window background shows through.
// Calling this at module scope runs it as early as the module is evaluated,
// before the first commit , which is what stops expo-splash-screen from
// auto-hiding on the CONTENT_APPEARED marker while the bundle is still loading.
void SplashScreen.preventAutoHideAsync();

// Foreground presentation for FCM notifications. Background/killed delivery is
// displayed by Android using the `sos`/`places` channels created at startup.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const type = notification.request.content.data?.type;
    const isAlert =
      type === "sos" || type === "place_event" || type === "low_battery";
    return {
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: isAlert,
      shouldSetBadge: false,
    };
  },
});

// Unique per-subscription suffix so hot reloads or app-state transitions
// never attach callbacks to an already-subscribed channel instance.
let layoutRealtimeSeq = 0;

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);
  const userId = useAuthStore((s) => s.userId);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const mapReady = useAuthStore((s) => s.mapReady);
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);
  const refreshPermissions = usePermissionStore((s) => s.refresh);
  const markBootComplete = useAppBootStore((s) => s.markBootComplete);
  const connStatus = useConnectionStore((s) => s.status);
  const connOffline = connStatus !== "online";
  const insets = useSafeAreaInsets();
  const stackInsets = useMemo(
    () => (connOffline ? { ...insets, top: 0 } : insets),
    [connOffline, insets]
  );

  useConnectionMonitor();

  const [bootReady, setBootReady] = useState(false);
  const [bootSplashDone, setBootSplashDone] = useState(false);
  const [appState, setAppState] = useState<AppStateStatus>(() =>
    AppState.currentState === "background" || AppState.currentState === "inactive"
      ? AppState.currentState
      : "active"
  );

  // Bounded fallback so a silent map-style load failure can't keep the boot
  // splash on screen forever: release BootSplash after BOOT_FALLBACK_MS even
  // if markMapReady() never fires. Do not depend on bootReady here , that
  // becomes true on the first layout and would cancel this timer immediately.
  const BOOT_FALLBACK_MS = 4000;
  const [bootFallback, setBootFallback] = useState(false);

  useEffect(() => {
    if (mapReady || bootFallback) return;
    const t = setTimeout(() => setBootFallback(true), BOOT_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [mapReady, bootFallback]);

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

  // Device push token lifecycle: register/sync on sign-in, launch and every
  // foreground resume, and re-register whenever FCM rotates the token.
  useEffect(() => {
    if (status !== "ready" || !userId) return;
    const retryQueuedLocations = async () => {
      if (await getSharingPaused().catch(() => false)) return;
      await flushPendingLocations(userId).catch(() => undefined);
    };

    void syncDevicePushToken();
    void retryQueuedLocations();
    void flushPendingHealth().then(() => reportDeviceHealth({ appState: "active" }));

    const tokenSub = Notifications.addPushTokenListener(handlePushTokenRotation);
    const appStateSub = AppState.addEventListener("change", (next) => {
      setAppState(next);
      if (next === "active") {
        void syncDevicePushToken();
        void retryQueuedLocations();
        void flushPendingHealth().then(() => reportDeviceHealth({ appState: "active" }));
        void verifyActiveDeviceSession({ notifyUser: true });
      }
    });
    return () => {
      tokenSub.remove();
      appStateSub.remove();
    };
  }, [status, userId]);

  // Keep local appState fresh when signed out so returning from background
  // attaches the Realtime listener cleanly once authenticated.
  useEffect(() => {
    if (status === "ready" && userId) return;
    const sub = AppState.addEventListener("change", setAppState);
    return () => sub.remove();
  }, [status, userId]);

  // Instant remote sign-out while active: listen for `user_devices` row
  // updates for this user and kick out immediately when `revoked_at` is set.
  useEffect(() => {
    if (status !== "ready" || !userId || appState !== "active") return;
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const subId = ++layoutRealtimeSeq;

    void (async () => {
      const [currentKey] = await Promise.all([
        getOrCreateDeviceKey().catch(() => null),
        syncRealtimeAuth().catch(() => undefined),
      ]);
      if (cancelled || !currentKey) return;

      channel = supabase
        .channel(`user-device-status:${userId}:${subId}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "user_devices",
            filter: `user_id=eq.${userId}`,
          },
          (payload: any) => {
            if (isDeviceRowRevokedForClient(payload?.new, userId, currentKey)) {
              void handleRemoteDeviceRevoked({ notifyUser: true });
            }
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [appState, status, userId]);

  // Notification channels must exist before FCM messages reference them.
  useEffect(() => {
    void ensurePushNotificationChannels();
  }, []);

  // Handle notification taps (deep links) while running and on cold start.
  const lastNotificationResponseIdRef = useRef<string | null>(null);
  useEffect(() => {
    const openFromResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const request = response.notification.request;
      if (lastNotificationResponseIdRef.current === request.identifier) return;

      const data = request.content.data ?? {};
      const url = typeof data.url === "string" ? data.url : null;
      if (!url || !url.startsWith("safecordon://")) return;

      lastNotificationResponseIdRef.current = request.identifier;
      const focus = parseMapFocusUrl(url) ?? parseMapFocusFromPayload(data);
      if (focus) {
        useNotificationInboxStore.getState().setPendingMapFocus(focus);
      }
      Linking.openURL(url).catch(() => undefined);
    };

    const sub = Notifications.addNotificationResponseReceivedListener(openFromResponse);
    // The response that launched the app can arrive before the listener is
    // attached; read it once on mount too. The identifier check de-dupes.
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => openFromResponse(response))
      .catch(() => undefined);
    return () => sub.remove();
  }, []);

  // Native SOS alarm notifications launch the app with an ACTION_VIEW intent
  // (not through expo-notifications), so capture the map focus from Linking
  // URLs as well. MapScreen keeps the target queued until auth/map are ready.
  useEffect(() => {
    const sub = Linking.addEventListener("url", ({ url }) => {
      queueMapFocusFromUrl(url);
    });
    void Linking.getInitialURL()
      .then((url) => queueMapFocusFromUrl(url))
      .catch(() => undefined);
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
  const isReady =
    bootReady &&
    status === "ready" &&
    (!hasCompletedOnboarding || mapReady || bootFallback);

  // Keep BootSplash mounted through its fade-out; only unmount after its
  // onFinish callback fires. Gating permission prompts on the same flag means
  // nothing shifts underneath a half-faded splash.
  const showBoot = !bootSplashDone;

  // Keep permission prompts and location work gated until the splash is gone.
  useEffect(() => {
    if (!showBoot) markBootComplete();
  }, [showBoot, markBootComplete]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: "#240047" }}>
      <MotionProvider>
      <View style={{ flex: 1 }}>
        <StatusBar style={connOffline ? "light" : "dark"} />
        <ConnectionBanner />
        <GlobalDialog />
        <SafeAreaInsetsContext.Provider value={stackInsets}>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: TOP_SCRIM_COLOR },
            headerBackground: () => <TopScrimHeaderBackground />,
            headerShadowVisible: false,
            ...(connOffline ? { headerStatusBarHeight: 0 } : {}),
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="map" options={{ headerShown: false }} />
          <Stack.Screen
            name="member/[userId]"
            options={{ headerShown: false }}
          />
          <Stack.Screen name="places" options={{ headerShown: false }} />
          <Stack.Screen
            name="activity-insights"
            options={{ headerShown: false }}
          />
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
            name="live-links"
            options={{ headerTitle: "Live Location Links" }}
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
            name="emergency-contacts"
            options={{ headerTitle: "Emergency Contacts" }}
          />
          <Stack.Screen
            name="emergency-contact"
            options={{ headerTitle: "Emergency Contact" }}
          />
          <Stack.Screen
            name="notification-settings"
            options={{ headerTitle: "Alert settings" }}
          />
          <Stack.Screen
            name="notifications"
            options={{ headerTitle: "Notifications" }}
          />
          <Stack.Screen
            name="data-export"
            options={{ headerTitle: "Data Export" }}
          />
          <Stack.Screen
            name="legal"
            options={{ headerTitle: "Legal" }}
          />
          <Stack.Screen
            name="delete-account"
            options={{ headerTitle: "Delete Account" }}
          />
          <Stack.Screen
            name="support"
            options={{ headerTitle: "Help & Support" }}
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
        </SafeAreaInsetsContext.Provider>
        {showBoot && (
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
            <BootSplash
              onFinish={() => setBootSplashDone(true)}
              onLayout={onBootLayout}
              isReady={isReady}
            />
          </View>
        )}
      </View>
      </MotionProvider>
    </GestureHandlerRootView>
  );
}
