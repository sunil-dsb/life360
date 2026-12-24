import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { signOutUser } from "@/features/auth/services/auth";
import { handleRemoteDeviceRevoked } from "@/features/auth/services/remoteSignOut";
import { useAuthStore } from "@/features/auth/store/authStore";
import {
  ContentSwap,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  hideDialog,
  showDialog,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  BUTTON_INK_ROSE,
  elevatedButtonStyle,
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { formatOsVersionLabel } from "../services/devicePolicy";
import {
  getMyDevices,
  revokeDevice,
  revokeOtherDevices,
  syncCurrentDevice,
} from "../services/devices";
import type { UserDeviceDto } from "../types";

function formatLastActive(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return "Active just now";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `Active ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Active ${hrs}h ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function platformIcon(platform: UserDeviceDto["platform"]): keyof typeof Ionicons.glyphMap {
  if (platform === "android") return "logo-android";
  if (platform === "ios") return "logo-apple";
  return "phone-portrait-outline";
}

function DeviceCardSkeleton({ current = false }: { current?: boolean }) {
  return (
    <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
      <View style={styles.deviceRow}>
        <Skeleton width={42} height={42} radius={12} />
        <View style={styles.deviceInfo}>
          <View style={styles.nameRow}>
            <Skeleton width={current ? 118 : 104} height={15} radius={5} />
            {current ? <Skeleton width={74} height={18} radius={9} /> : null}
          </View>
          <Skeleton width={156} height={12} radius={5} />
          <Skeleton width={112} height={12} radius={5} />
        </View>
        <Skeleton width={68} height={30} radius={15} />
      </View>
    </SolidSurface>
  );
}

function DevicesSkeleton() {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      <SkeletonGroup>
        <View style={styles.skeletonHelper}>
          <Skeleton width="94%" height={12} radius={5} />
          <Skeleton
            width="76%"
            height={12}
            radius={5}
            style={styles.skeletonGapSmall}
          />
        </View>
        <DeviceCardSkeleton current />
        <DeviceCardSkeleton />
        <DeviceCardSkeleton />
      </SkeletonGroup>
    </ScrollView>
  );
}

export default function DevicesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const [devices, setDevices] = useState<UserDeviceDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const syncRes = await syncCurrentDevice({ isLogin: false });
        if (cancelled) return;
        if (syncRes.revoked) {
          await handleRemoteDeviceRevoked({ notifyUser: true });
          return;
        }
        const list = await getMyDevices();
        if (cancelled) return;
        // Put the current device first for quick recognition.
        setDevices(
          [...list].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
        );
        setError(null);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load signed-in devices.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const otherDevicesCount = devices.filter((d) => !d.isCurrent).length;

  const handleRevoke = (device: UserDeviceDto) => {
    if (device.isCurrent) {
      showDialog({
        tone: "danger",
        icon: "log-out-outline",
        title: "Sign out this device?",
        message: "You will be signed out and location sharing will stop.",
        confirmLabel: "Sign out",
        cancelLabel: "Cancel",
        onConfirm: async () => {
          await signOutUser();
          clearAuth();
          hideDialog();
          router.replace("/");
        },
      });
      return;
    }

    showDialog({
      tone: "danger",
      icon: "log-out-outline",
      title: `Sign out ${device.deviceName}?`,
      message: "This device will be signed out immediately and stop receiving alerts.",
      confirmLabel: "Sign out device",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await revokeDevice(device.id);
        setDevices((curr) => curr.filter((d) => d.id !== device.id));
      },
    });
  };

  const handleRevokeOthers = () => {
    if (otherDevicesCount === 0) return;
    showDialog({
      tone: "danger",
      icon: "log-out-outline",
      title: "Sign out all other devices?",
      message:
        "All other sessions will be signed out immediately and stop receiving alerts until signed in again.",
      confirmLabel: "Sign out others",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await revokeOtherDevices();
        setDevices((curr) => curr.filter((d) => d.isCurrent));
      },
    });
  };

  const stateKey =
    devices.length === 0
      ? loading
        ? "loading"
        : error
          ? "error"
          : "empty"
      : "ready";

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <DevicesSkeleton />
        ) : stateKey === "error" && error ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load devices"
              message={error}
              onRetry={() => {
                setLoading(true);
                setError(null);
                setReloadTick((t) => t + 1);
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
        <Text style={styles.helperText}>
          Active phones signed into your SafeCordon account. Sign out any device you no
          longer recognize.
        </Text>

        {devices.length === 0 ? (
          <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
            <View style={styles.emptyBox}>
              <Ionicons name="phone-portrait-outline" size={28} color={GLASS_INK_MUTED} />
              <Text style={styles.emptyText}>No active devices found.</Text>
            </View>
          </SolidSurface>
        ) : (
          <>
            {devices.map((device) => {
              const metaParts = [
                formatOsVersionLabel(device.osVersion),
                device.appVersion ? `v${device.appVersion}` : null,
              ].filter(Boolean);

              return (
                <SolidSurface
                  key={device.id}
                  style={styles.card}
                  washColor="#FFFFFF"
                  shadowless
                >
                  <View style={styles.deviceRow}>
                    <View style={styles.iconTile}>
                      <Ionicons
                        name={platformIcon(device.platform)}
                        size={22}
                        color={GLASS_PURPLE}
                      />
                    </View>

                    <View style={styles.deviceInfo}>
                      <View style={styles.nameRow}>
                        <Text style={styles.deviceName} numberOfLines={1}>
                          {device.deviceName}
                        </Text>
                        {device.isCurrent && (
                          <View style={styles.currentBadge}>
                            <Text style={styles.currentBadgeText}>This device</Text>
                          </View>
                        )}
                      </View>
                      {metaParts.length > 0 && (
                        <Text style={styles.metaText}>{metaParts.join(" · ")}</Text>
                      )}
                      <Text style={styles.metaText}>
                        {formatLastActive(device.lastActiveAt)}
                      </Text>
                    </View>

                    <TouchableOpacity
                      style={styles.revokeButton}
                      activeOpacity={0.75}
                      onPress={() => handleRevoke(device)}
                      accessibilityRole="button"
                      accessibilityLabel={`Sign out ${device.deviceName}`}
                    >
                      <Text style={styles.revokeButtonText}>Sign out</Text>
                    </TouchableOpacity>
                  </View>
                </SolidSurface>
              );
            })}

            {otherDevicesCount > 0 && (
              <View style={styles.bulkActionWrap}>
                <TouchableOpacity
                  style={styles.revokeAllButton}
                  activeOpacity={0.78}
                  onPress={handleRevokeOthers}
                  accessibilityRole="button"
                  accessibilityLabel={`Sign out ${otherDevicesCount} other devices`}
                >
                  <Ionicons name="log-out-outline" size={16} color={BUTTON_INK_ROSE} />
                  <Text style={styles.revokeAllButtonText}>
                    Sign out all other devices ({otherDevicesCount})
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </ScrollView>
        )}
      </ContentSwap>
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
    paddingTop: 14,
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
  helperText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  skeletonHelper: {
    marginHorizontal: 16,
    marginBottom: 14,
  },
  skeletonGapSmall: {
    marginTop: 5,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 10,
    overflow: "hidden",
  },
  deviceRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    gap: 12,
  },
  iconTile: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  deviceInfo: {
    flex: 1,
    gap: 2,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  deviceName: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
    flexShrink: 1,
  },
  currentBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  currentBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: GLASS_GREEN,
  },
  metaText: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  revokeButton: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    ...elevatedButtonStyle("rose", "compact"),
  },
  revokeButtonText: {
    fontSize: 12,
    fontWeight: "600",
    color: BUTTON_INK_ROSE,
  },
  bulkActionWrap: {
    marginHorizontal: 16,
    marginTop: 6,
  },
  revokeAllButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 16,
    ...elevatedButtonStyle("rose", "default"),
  },
  revokeAllButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: BUTTON_INK_ROSE,
  },
  emptyBox: {
    padding: 28,
    alignItems: "center",
    gap: 8,
  },
  emptyText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
});
