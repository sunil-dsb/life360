import Ionicons from "@expo/vector-icons/Ionicons";
import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { signOutUser } from "@/features/auth/services/auth";
import { useAuthStore } from "@/features/auth/store/authStore";
import { applySharingPaused } from "@/features/locations/services/sharing";
import { getSharingPaused } from "@/lib/db";
import {
  GlassButton,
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
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { ProfileAvatar } from "../components/ProfileAvatar";
import { getMyDevices } from "../services/devices";
import { getMyProfile } from "../services/profile";
import type { ProfileDto } from "../types";

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((s) => s.userId);
  const storeName = useAuthStore((s) => s.displayName);
  const storeAvatar = useAuthStore((s) => s.avatarUrl);
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [sharingPaused, setSharingPaused] = useState(false);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSettings = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const [prof, paused, devices] = await Promise.all([
        getMyProfile(),
        getSharingPaused().catch(() => false),
        getMyDevices().catch(() => []),
      ]);
      if (isCancelled?.()) return;
      setProfile(prof);
      setSharingPaused(paused);
      setDeviceCount(devices.length);
      setError(null);
    } catch (e) {
      if (!isCancelled?.()) {
        setError(e instanceof Error ? e.message : "Failed to load settings.");
      }
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, []);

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
    setSharingBusy(true);
    setSharingPaused(paused);
    try {
      await applySharingPaused(paused, userId);
    } catch (e) {
      setSharingPaused(!paused);
      showDialog({
        icon: "alert-circle-outline",
        title: "Sharing update failed",
        message: e instanceof Error ? e.message : "Could not update location sharing.",
        confirmLabel: "OK",
      });
    } finally {
      setSharingBusy(false);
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
        clearAuth();
        hideDialog();
        router.replace("/");
      },
    });
  };

  if (loading && !profile) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={GLASS_PURPLE} />
      </View>
    );
  }

  if (error && !profile) {
    return (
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
    );
  }

  const displayName = profile?.displayName ?? storeName ?? "Your Profile";
  const avatarUri = profile?.avatarUrl ?? storeAvatar ?? null;
  const subtitle = profile?.phone || profile?.email || "Add phone or photo";

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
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

        {/* Location sharing (T-056) */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Location sharing</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Share my location</Text>
              <Text style={styles.rowDesc}>
                When off, this device stops sending your location and your circle will
                see you as offline.
              </Text>
            </View>
            <Switch
              value={!sharingPaused}
              onValueChange={(share) => void handleToggleSharing(share)}
              disabled={sharingBusy}
              trackColor={{ false: "rgba(26, 26, 30, 0.25)", true: GLASS_PURPLE }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Share my location"
            />
          </View>
        </SolidSurface>

        {/* Security & Devices (T-011 / T-059) */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Security &amp; circles</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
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

        {/* Account actions */}
        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Account</Text>
        </View>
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
  rowDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
    marginTop: 2,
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
