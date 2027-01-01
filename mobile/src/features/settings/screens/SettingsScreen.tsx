import Ionicons from "@expo/vector-icons/Ionicons";
import Feather from "@expo/vector-icons/Feather";
import Constants from "expo-constants";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { signOutUser } from "@/features/auth/services/auth";
import { useAuthStore } from "@/features/auth/store/authStore";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import { useConnectionStore } from "@/shared/store/connectionStore";
import {
  applyBatterySharingPaused,
  applySharingPaused,
  applySpeedSharingPaused,
  getLastLocationSyncError,
  getLastMetricSyncError,
  getMyCircleSharing,
  setMyCircleSharing,
  syncPendingSharingState,
} from "@/features/locations/services/sharing";
import {
  shouldPromptPauseAll,
  type CircleSharingOption,
} from "@/features/locations/services/circleSharingPolicy";
import {
  getBatterySharingPaused,
  getMetricSharingSyncPending,
  getPendingCircleSharing,
  getSharingPaused,
  getSharingSyncPending,
  getSpeedSharingPaused,
  setBatterySharingPaused as persistBatterySharingPaused,
  setSpeedSharingPaused as persistSpeedSharingPaused,
} from "@/lib/db";
import {
  ContentSwap,
  GlassButton,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  hideDialog,
  showDialog,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { CircleSharingSheet } from "../components/CircleSharingSheet";
import { SharedDetailsSheet } from "../components/SharedDetailsSheet";
import { ProfileAvatar } from "../components/ProfileAvatar";
import { getMyDevices } from "../services/devices";
import { getEmergencyContacts } from "../services/emergencyContacts";
import { getMyProfile } from "../services/profile";
import type { ProfileDto } from "../types";

const APP_VERSION = Constants.expoConfig?.version ?? "1.0.0";

function NavRowSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <View style={styles.navRow}>
      <Skeleton width={38} height={38} radius={11} />
      <View style={styles.navTextWrap}>
        <Skeleton width={wide ? 170 : 128} height={15} radius={5} />
        <Skeleton
          width={wide ? 224 : 172}
          height={12}
          radius={5}
          style={styles.skeletonGapSmall}
        />
      </View>
      <Skeleton width={16} height={16} radius={8} />
    </View>
  );
}

function SettingsSkeleton() {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.skeletonScroll}
    >
      <SkeletonGroup>
        <View style={styles.sectionLabel}>
          <Skeleton width={68} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.profileRow}>
            <Skeleton width={56} height={56} radius={28} />
            <View style={styles.profileInfo}>
              <Skeleton width={148} height={18} radius={5} />
              <Skeleton
                width={186}
                height={13}
                radius={5}
                style={styles.skeletonGap}
              />
            </View>
            <Skeleton width={62} height={30} radius={15} />
          </View>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={136} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Skeleton width={132} height={15} radius={5} />
              <Skeleton
                width="100%"
                height={12}
                radius={5}
                style={styles.skeletonGap}
              />
              <Skeleton
                width="82%"
                height={12}
                radius={5}
                style={styles.skeletonGapSmall}
              />
            </View>
            <Skeleton width={48} height={28} radius={14} />
          </View>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={86} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <NavRowSkeleton wide />
          <View style={styles.divider} />
          <NavRowSkeleton wide />
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={150} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <NavRowSkeleton />
          <View style={styles.divider} />
          <NavRowSkeleton />
          <View style={styles.divider} />
          <NavRowSkeleton />
        </SolidSurface>
      </SkeletonGroup>
    </ScrollView>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((s) => s.userId);
  const storeName = useAuthStore((s) => s.displayName);
  const storeAvatar = useAuthStore((s) => s.avatarUrl);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const unreadNotifications = useNotificationInboxStore((s) => s.unreadCount);
  const connStatus = useConnectionStore((s) => s.status);
  const refreshUnreadNotifications = useNotificationInboxStore(
    (s) => s.refreshUnreadCount
  );

  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [emergencyContactCount, setEmergencyContactCount] = useState<number | null>(null);
  const [sharingPaused, setSharingPaused] = useState(false);
  const [batterySharingPaused, setBatterySharingPaused] = useState(false);
  const [speedSharingPaused, setSpeedSharingPaused] = useState(false);
  const [sharingSyncPending, setSharingSyncPending] = useState(false);
  const [metricSyncPending, setMetricSyncPending] = useState(false);
  const [locationSyncError, setLocationSyncError] = useState<string | null>(null);
  const [metricSyncError, setMetricSyncError] = useState<string | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);
  const [circleSharing, setCircleSharing] = useState<CircleSharingOption[]>([]);
  const [pendingCircleIds, setPendingCircleIds] = useState<Set<string>>(new Set());
  const [circleSheetOpen, setCircleSheetOpen] = useState(false);
  const [detailsSheetOpen, setDetailsSheetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const masterToggleSeqRef = useRef(0);
  const metricToggleSeqRef = useRef(0);

  const loadSettings = useCallback(async (isCancelled?: () => boolean) => {
    try {
      await syncPendingSharingState().catch(() => false);
      const [
        prof,
        paused,
        batteryPaused,
        speedPaused,
        devices,
        contacts,
        syncPending,
        metricsPending,
        circles,
        pendingCircles,
      ] = await Promise.all([
        getMyProfile(),
        getSharingPaused().catch(() => false),
        getBatterySharingPaused().catch(() => false),
        getSpeedSharingPaused().catch(() => false),
        getMyDevices().catch(() => []),
        getEmergencyContacts().catch(() => []),
        getSharingSyncPending().catch(() => false),
        getMetricSharingSyncPending().catch(() => false),
        getMyCircleSharing().catch(() => [] as CircleSharingOption[]),
        getPendingCircleSharing().catch(() => ({} as Record<string, boolean>)),
        refreshUnreadNotifications().catch(() => 0),
      ]);
      if (isCancelled?.()) return;
      setProfile(prof);
      setSharingPaused(paused);
      setBatterySharingPaused(
        metricsPending
          ? batteryPaused
          : prof.batterySharingEnabled === false || batteryPaused
      );
      setSpeedSharingPaused(
        metricsPending
          ? speedPaused
          : prof.speedSharingEnabled === false || speedPaused
      );
      setSharingSyncPending(syncPending);
      setMetricSyncPending(metricsPending);
      setLocationSyncError(getLastLocationSyncError());
      setMetricSyncError(getLastMetricSyncError());
      setCircleSharing(circles);
      setPendingCircleIds(new Set(Object.keys(pendingCircles)));
      setDeviceCount(devices.length);
      setEmergencyContactCount(contacts.length);
      setError(null);
    } catch (e) {
      if (!isCancelled?.()) {
        setError(e instanceof Error ? e.message : "Failed to load settings.");
      }
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, [refreshUnreadNotifications]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void loadSettings(() => cancelled);
      return () => {
        cancelled = true;
      };
    }, [loadSettings])
  );

  const handleToggleSharing = async (share: boolean) => {
    const paused = !share;
    const seq = ++masterToggleSeqRef.current;
    setSharingPaused(paused);
    try {
      const synced = await applySharingPaused(paused, userId);
      if (seq === masterToggleSeqRef.current) {
        setSharingSyncPending(!synced);
        setLocationSyncError(getLastLocationSyncError());
      }
    } catch (e) {
      if (seq === masterToggleSeqRef.current) {
        setSharingPaused(!paused);
        setSharingSyncPending(false);
      }
      showDialog({
        icon: "alert-circle-outline",
        title: "Sharing update failed",
        message: e instanceof Error ? e.message : "Could not update location sharing.",
        confirmLabel: "OK",
      });
    }
  };

  const handleToggleBatterySharing = async (share: boolean) => {
    const paused = !share;
    const seq = ++metricToggleSeqRef.current;
    setBatterySharingPaused(paused);
    try {
      const synced = await applyBatterySharingPaused(paused);
      if (seq === metricToggleSeqRef.current) {
        setMetricSyncPending(!synced);
        setMetricSyncError(getLastMetricSyncError());
      }
    } catch (e) {
      if (seq === metricToggleSeqRef.current) {
        setBatterySharingPaused(!paused);
        setMetricSyncPending(false);
        void persistBatterySharingPaused(!paused).catch(() => undefined);
      }
      showDialog({
        icon: "alert-circle-outline",
        title: "Battery sharing update failed",
        message: e instanceof Error ? e.message : "Could not update battery sharing.",
        confirmLabel: "OK",
      });
    }
  };

  const handleToggleSpeedSharing = async (share: boolean) => {
    const paused = !share;
    const seq = ++metricToggleSeqRef.current;
    setSpeedSharingPaused(paused);
    try {
      const synced = await applySpeedSharingPaused(paused);
      if (seq === metricToggleSeqRef.current) {
        setMetricSyncPending(!synced);
        setMetricSyncError(getLastMetricSyncError());
      }
    } catch (e) {
      if (seq === metricToggleSeqRef.current) {
        setSpeedSharingPaused(!paused);
        setMetricSyncPending(false);
        void persistSpeedSharingPaused(!paused).catch(() => undefined);
      }
      showDialog({
        icon: "alert-circle-outline",
        title: "Speed sharing update failed",
        message: e instanceof Error ? e.message : "Could not update speed sharing.",
        confirmLabel: "OK",
      });
    }
  };

  const handleRetrySharingSync = async () => {
    if (retryingSync) return;
    setRetryingSync(true);
    try {
      await syncPendingSharingState();
      const [masterPending, metricsPending, circlePending] = await Promise.all([
        getSharingSyncPending().catch(() => false),
        getMetricSharingSyncPending().catch(() => false),
        getPendingCircleSharing().catch(() => ({} as Record<string, boolean>)),
      ]);
      setSharingSyncPending(masterPending);
      setMetricSyncPending(metricsPending);
      setLocationSyncError(getLastLocationSyncError());
      setMetricSyncError(getLastMetricSyncError());
      setPendingCircleIds(new Set(Object.keys(circlePending)));
    } catch {
      // Keep current pending indicators without flashing unrelated rows.
    } finally {
      setRetryingSync(false);
    }
  };

  const applyCircleToggle = async (
    circle: CircleSharingOption,
    enabled: boolean
  ): Promise<boolean> => {
    setCircleSharing((prev) =>
      prev.map((c) =>
        c.circleId === circle.circleId
          ? { ...c, locationSharingEnabled: enabled }
          : c
      )
    );
    try {
      const result = await setMyCircleSharing(circle.circleId, enabled);
      setLocationSyncError(getLastLocationSyncError());
      setPendingCircleIds((prev) => {
        const next = new Set(prev);
        if (result.synced) next.delete(circle.circleId);
        else next.add(circle.circleId);
        return next;
      });
      return true;
    } catch (e) {
      setCircleSharing((prev) =>
        prev.map((c) =>
          c.circleId === circle.circleId
            ? { ...c, locationSharingEnabled: !enabled }
            : c
        )
      );
      showDialog({
        icon: "alert-circle-outline",
        title: "Circle sharing update failed",
        message:
          e instanceof Error
            ? e.message
            : "Could not update sharing for this circle.",
        confirmLabel: "OK",
      });
      return false;
    }
  };

  const handleToggleCircleSharing = (circle: CircleSharingOption, nextEnabled: boolean) => {
    if (shouldPromptPauseAll(circleSharing, circle.circleId, nextEnabled)) {
      showDialog({
        icon: "pause-circle-outline",
        title: "Pause sharing for all circles?",
        message:
          "Turning off your last circle stops GPS sharing for everyone and saves battery. Turn Share my location back on anytime.",
        confirmLabel: "Pause all",
        cancelLabel: "Cancel",
        onConfirm: async () => {
          hideDialog();
          await handleToggleSharing(false);
        },
      });
      return;
    }
    void applyCircleToggle(circle, nextEnabled);
  };

  const handleSelectAllCircles = async () => {
    const disabled = circleSharing.filter((c) => !c.locationSharingEnabled);
    for (const circle of disabled) {
      const ok = await applyCircleToggle(circle, true);
      if (!ok) break;
    }
  };

  const handleSignOut = () => {
    showDialog({
      tone: "danger",
      icon: "log-out-outline",
      title: "Sign out?",
      message: "You will need to sign in again. Location sharing from this device will stop.",
      confirmLabel: "Sign out",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await signOutUser();
        useNotificationInboxStore.getState().reset();
        clearAuth();
        hideDialog();
        router.replace("/");
      },
    });
  };

  const stateKey = profile
    ? "ready"
    : loading
      ? "loading"
      : error
        ? "error"
        : "ready";

  const displayName = profile?.displayName ?? storeName ?? "Your Profile";
  const avatarUri = profile?.avatarUrl ?? storeAvatar ?? null;
  const subtitle = profile?.phone || profile?.email || "Add phone or photo";

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <SettingsSkeleton />
        ) : stateKey === "error" && error ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load account settings"
              message={error}
              onRetry={() => {
                setLoading(true);
                setError(null);
                void loadSettings();
              }}
            />
          </View>
        ) : (
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        {/* Profile summary -> opens Edit Profile (T-055) */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Profile</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.profileRow}
            activeOpacity={0.75}
            onPress={() => router.push("/edit-profile")}
            accessibilityRole="button"
            accessibilityLabel="Edit profile"
          >
            <ProfileAvatar uri={avatarUri} name={displayName} size={56} />
            <View style={styles.profileInfo}>
              <Text style={styles.profileName} numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={styles.profileSub} numberOfLines={1}>
                {subtitle}
              </Text>
              {profile?.googleConnected && (
                <View style={styles.googlePill}>
                  <Ionicons name="checkmark-circle" size={12} color={GLASS_GREEN} />
                  <Text style={styles.googlePillText}>Google linked</Text>
                </View>
              )}
            </View>
            <View style={styles.editBadge}>
              <Feather name="edit-2" size={13} color={GLASS_PURPLE} />
              <Text style={styles.editBadgeText}>Edit</Text>
            </View>
          </TouchableOpacity>
        </SolidSurface>

        {/* Privacy & sharing (T-056) */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Privacy &amp; sharing</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => setCircleSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Manage location sharing and circles"
          >
            <View
              style={[
                styles.navIconTile,
                sharingPaused && styles.navIconTileMuted,
              ]}
            >
              <Ionicons
                name={sharingPaused ? "location-outline" : "location"}
                size={20}
                color={sharingPaused ? GLASS_INK_MUTED : GLASS_PURPLE}
              />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Location sharing</Text>
              <Text style={styles.navSub} numberOfLines={1}>
                {sharingPaused
                  ? "Paused for all circles"
                  : circleSharing.length === 0
                    ? "On · No circles yet"
                    : (() => {
                        const enabledCount = circleSharing.filter(
                          (c) => c.locationSharingEnabled
                        ).length;
                        if (enabledCount === 0) return "On · No circles selected";
                        if (enabledCount === circleSharing.length) {
                          return circleSharing.length === 1
                            ? "On · 1 circle"
                            : `On · All ${circleSharing.length} circles`;
                        }
                        return `On · ${enabledCount} of ${circleSharing.length} circles`;
                      })()}
              </Text>
              {connStatus === "offline" &&
              (sharingSyncPending || pendingCircleIds.size > 0) ? (
                <Text style={styles.syncHint}>Saved offline.</Text>
              ) : null}
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => setDetailsSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Manage shared battery and speed details"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="options-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Shared details</Text>
              <Text style={styles.navSub} numberOfLines={1}>
                {sharingPaused
                  ? "Paused while location is off"
                  : !batterySharingPaused && !speedSharingPaused
                    ? "Battery & speed on"
                    : batterySharingPaused && speedSharingPaused
                      ? "Battery & speed paused"
                      : batterySharingPaused
                        ? "Battery paused · Speed on"
                        : "Battery on · Speed paused"}
              </Text>
              {connStatus === "offline" && metricSyncPending ? (
                <Text style={styles.syncHint}>Saved offline.</Text>
              ) : null}
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/live-links")}
            accessibilityRole="button"
            accessibilityLabel="Manage temporary live location links"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="link-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Live location links</Text>
              <Text style={styles.navSub} numberOfLines={1}>
                Temporary 15m to 8h web tracking links
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>
        </SolidSurface>

        {/* Notifications */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Notifications</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/notification-settings")}
            accessibilityRole="button"
            accessibilityLabel="Notification settings"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="notifications-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Alerts &amp; quiet hours</Text>
              <Text style={styles.navSub}>
                Place alerts, low battery, SOS &amp; quiet hours
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/notifications")}
            accessibilityRole="button"
            accessibilityLabel="Notification history"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="mail-unread-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Notification history</Text>
              <Text style={styles.navSub}>
                {unreadNotifications > 0
                  ? `${unreadNotifications} unread alert${unreadNotifications === 1 ? "" : "s"}`
                  : "View SOS, place and low battery alerts"}
              </Text>
            </View>
            {unreadNotifications > 0 && (
              <View style={styles.unreadPill}>
                <Text style={styles.unreadPillText}>
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </Text>
              </View>
            )}
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>
        </SolidSurface>

        {/* Security & Devices (T-011 / T-059) */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Security &amp; circles</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/emergency-contacts")}
            accessibilityRole="button"
            accessibilityLabel="Emergency contacts"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="heart-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Emergency contacts</Text>
              <Text style={styles.navSub}>
                {emergencyContactCount == null
                  ? "Add people to reach in an emergency"
                  : emergencyContactCount === 0
                    ? "No contacts added yet"
                    : emergencyContactCount === 1
                      ? "1 emergency contact"
                      : `${emergencyContactCount} emergency contacts`}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/devices")}
            accessibilityRole="button"
            accessibilityLabel="Signed-in devices"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="phone-portrait-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Signed-in devices</Text>
              <Text style={styles.navSub}>
                {deviceCount == null
                  ? "View active sessions"
                  : deviceCount === 1
                    ? "1 active device"
                    : `${deviceCount} active devices`}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/circle-settings")}
            accessibilityRole="button"
            accessibilityLabel="Circle settings"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="people-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Circle settings</Text>
              <Text style={styles.navSub}>Rename, icon, members &amp; invites</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>
        </SolidSurface>

        {/* Account, legal & app actions */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Account</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/data-export")}
            accessibilityRole="button"
            accessibilityLabel="Export my data"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="cloud-download-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Export my data</Text>
              <Text style={styles.navSub}>
                Get a copy of your account &amp; location data
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/legal?section=privacy")}
            accessibilityRole="button"
            accessibilityLabel="Privacy Policy"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="shield-checkmark-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Privacy Policy</Text>
              <Text style={styles.navSub}>How your data is handled</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/legal?section=terms")}
            accessibilityRole="button"
            accessibilityLabel="Terms of Service"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="document-text-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Terms of Service</Text>
              <Text style={styles.navSub}>Rules for using SafeCordon</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>

          <View style={styles.divider} />

          <View style={styles.navRow} accessible accessibilityLabel={`App version ${APP_VERSION}`}>
            <View style={styles.navIconTile}>
              <Ionicons name="information-circle-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>App version</Text>
            </View>
            <Text style={styles.navValue}>{`v${APP_VERSION}`}</Text>
          </View>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/delete-account")}
            accessibilityRole="button"
            accessibilityLabel="Delete account"
          >
            <View style={styles.navIconTileDanger}>
              <Ionicons name="trash-outline" size={20} color={GLASS_RED} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitleDanger}>Delete account</Text>
              <Text style={styles.navSub}>
                Permanently erase your account &amp; data
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>
        </SolidSurface>

        {/* Help & support */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Help</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/support")}
            accessibilityRole="button"
            accessibilityLabel="Help and support"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="help-circle-outline" size={20} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.rowTitle}>Help &amp; support</Text>
              <Text style={styles.navSub}>
                FAQs, troubleshooting &amp; contact us
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
          </TouchableOpacity>
        </SolidSurface>

        <View style={styles.signOutWrap}>
          <GlassButton
            variant="rose"
            icon="log-out-outline"
            onPress={handleSignOut}
            fullWidth
            height={50}
          >
            Sign out
          </GlassButton>
        </View>
      </ScrollView>
        )}
      </ContentSwap>
      <CircleSharingSheet
        visible={circleSheetOpen}
        circles={circleSharing}
        masterPaused={sharingPaused}
        retryingSync={retryingSync}
        masterSyncPending={sharingSyncPending}
        syncError={locationSyncError}
        isOffline={connStatus === "offline"}
        pendingCircleIds={pendingCircleIds}
        onToggleMaster={(share) => void handleToggleSharing(share)}
        onToggleCircle={handleToggleCircleSharing}
        onSelectAll={() => void handleSelectAllCircles()}
        onRetrySync={() => void handleRetrySharingSync()}
        onClose={() => setCircleSheetOpen(false)}
      />
      <SharedDetailsSheet
        visible={detailsSheetOpen}
        masterPaused={sharingPaused}
        batteryPaused={batterySharingPaused}
        speedPaused={speedSharingPaused}
        retryingSync={retryingSync}
        syncPending={metricSyncPending}
        syncError={metricSyncError}
        isOffline={connStatus === "offline"}
        onToggleBattery={(share) => void handleToggleBatterySharing(share)}
        onToggleSpeed={(share) => void handleToggleSpeedSharing(share)}
        onRetrySync={() => void handleRetrySharingSync()}
        onClose={() => setDetailsSheetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: 12,
  },
  center: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
    alignItems: "center",
    justifyContent: "center",
  },
  skeletonScroll: {
    paddingTop: 12,
    paddingBottom: 24,
  },
  skeletonGap: {
    marginTop: 4,
  },
  skeletonGapSmall: {
    marginTop: 3,
  },
  errorWrap: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    gap: 14,
  },
  profileInfo: {
    flex: 1,
    gap: 3,
  },
  profileName: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  profileSub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
  },
  googlePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  googlePillText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_GREEN,
  },
  editBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  editBadgeText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  navIconTileMuted: {
    backgroundColor: "rgba(26, 26, 30, 0.06)",
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    gap: 12,
  },
  rowTextWrap: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  rowTitleDanger: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_RED,
  },
  navIconTileDanger: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  syncHint: {
    fontSize: 12,
    lineHeight: 16,
    color: GLASS_PURPLE,
    marginTop: 4,
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  navIconTile: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  navTextWrap: {
    flex: 1,
    gap: 2,
  },
  navSub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
  },
  navValue: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  unreadPill: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
  },
  unreadPillText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 16,
  },
  signOutWrap: {
    marginHorizontal: 16,
    marginBottom: 16,
  },
});
