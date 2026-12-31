import { StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useCallback, useState } from "react";

import {
  Collapsible,
  ContentSwap,
  GlassDialog,
  GlassIconButton,
  Skeleton,
  SkeletonGroup,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { SheetHeader } from "@/shared/components/SheetHeader";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import { useLocationStore } from "@/features/locations/store/locationStore";
import { isDevDummyUserId } from "@/features/locations/dev/devSimulatorStore";
import { useAuthStore } from "@/features/auth/store/authStore";
import { leaveCircle, removeMember } from "@/features/circles/services/circles";
import { cleanupAfterCircleExit } from "@/features/circles/services/circleCleanup";
import { formatDuration, sinceLabel } from "@/features/locations/utils/geo";
import { isSharingPaused } from "@/features/locations/utils/sharing";
import { describeTrackingStatus } from "@/features/locations/utils/trackingStatus";
import { ProfileAvatar } from "@/features/settings/components/ProfileAvatar";
import { useCirclePresence } from "@/features/locations/hooks/useCirclePresence";

type MembersSheetProps = {
  onClose: () => void;
  onMemberFocus?: (userId: string) => void;
  circleId: string | null;
  myRole: "admin" | "member" | null;
  myUserId?: string | null;
  roles: Record<string, string>;
  myLat: number | null;
  myLng: number | null;
  /** Member currently selected on the map , only this row is highlighted. */
  selectedUserId?: string | null;
};

function presenceColor(status: string | undefined, paused = false): string {
  if (paused) return GLASS_PURPLE;
  switch (status) {
    case "offline": return "#9CA3AF";
    case "idle": return "#F59E0B";
    default: return GLASS_GREEN;
  }
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}

/** Placeholder rows matching a real member row's footprint. */
function MemberRowSkeleton() {
  return (
    <View style={styles.row}>
      <Skeleton width={44} height={44} radius={22} />
      <View style={styles.info}>
        <Skeleton width={128} height={15} radius={5} />
        <Skeleton
          width={104}
          height={13}
          radius={5}
          style={styles.skeletonGap}
        />
        <Skeleton
          width={168}
          height={11}
          radius={5}
          style={styles.skeletonGap}
        />
      </View>
    </View>
  );
}

function MemberListSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonList}>
      <MemberRowSkeleton />
      <MemberRowSkeleton />
      <MemberRowSkeleton />
      <MemberRowSkeleton />
    </SkeletonGroup>
  );
}

export function MembersSheet({
  onClose,
  onMemberFocus,
  circleId,
  myRole,
  myUserId: propMyUserId,
  roles,
  myLat,
  myLng,
  selectedUserId,
}: MembersSheetProps) {
  const { members, removeMember: removeMemberStore } = useLocationStore();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Keep ScrollView strictly within GlassSheet's 88% cap minus SheetHeader and
  // bottom safe area so long member lists scroll completely without clipping.
  const maxListHeight = Math.max(
    220,
    Math.round(windowHeight * 0.88 - insets.bottom - 96)
  );
  const authUserId = useAuthStore((s) => s.userId);
  const myUserId = propMyUserId ?? authUserId;
  const [confirmTarget, setConfirmTarget] = useState<{
    userId: string;
    displayName: string;
  } | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const isAdmin = myRole === "admin";

  const membersArray = Object.values(members).filter(Boolean) as {
    userId: string;
    displayName: string;
    avatarUrl?: string | null;
    lat: number;
    lng: number;
    batteryLevel: number | null;
    isCharging: boolean;
    lastSeenAt: string;
    status?: string;
    sharingPaused?: boolean;
    batterySharingPaused?: boolean;
    speedSharingPaused?: boolean;
  }[];

  const {
    presenceMap,
    loaded: presenceLoaded,
    error: presenceError,
    refresh: refreshPresence,
  } = useCirclePresence(circleId ?? null, !!circleId);

  // Presence is an enrichment, not a gate: the member rows come from the
  // store immediately and fill in their status text when presence arrives.
  const checkingPresence =
    Boolean(circleId) && !presenceError && !presenceLoaded;
  const listState = membersArray.length > 0
    ? "ready"
    : checkingPresence
      ? "loading"
      : presenceError
        ? "error"
        : "empty";

  const handleRowPress = (userId: string) => {
    void onMemberFocus?.(userId);
  };

  const handleRemove = useCallback(
    (target: { userId: string; displayName: string }) => {
      if (!circleId || !myUserId) return;
      const isSelf = target.userId === myUserId;
      if (!isAdmin && !isSelf) return;
      setRemoveError(null);
      setConfirmTarget(target);
    },
    [circleId, myUserId, isAdmin]
  );

  const dialogTarget = confirmTarget;
  const dialogIsSelf = dialogTarget?.userId === myUserId;

  const handleDialogConfirm = useCallback(async () => {
    if (!circleId || !myUserId || !dialogTarget) return;
    if (isDevDummyUserId(dialogTarget.userId)) {
      removeMemberStore(dialogTarget.userId);
      setConfirmTarget(null);
      return;
    }
    setRemoving(true);
    setRemoveError(null);
    try {
      if (dialogIsSelf) {
        await leaveCircle(circleId);
        await cleanupAfterCircleExit(circleId);
        setConfirmTarget(null);
        onClose();
      } else {
        await removeMember(circleId, dialogTarget.userId);
        removeMemberStore(dialogTarget.userId);
        setConfirmTarget(null);
      }
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : String(e));
    } finally {
      setRemoving(false);
    }
  }, [circleId, myUserId, dialogTarget, dialogIsSelf, onClose, removeMemberStore]);

  const handleDialogCancel = useCallback(() => {
    if (removing) return;
    setConfirmTarget(null);
    setRemoveError(null);
  }, [removing]);

  return (
    <View style={styles.container}>
      <SheetHeader
        leadingIcon="people-outline"
        leadingColor={GLASS_PURPLE}
        title="Circle"
        onClose={onClose}
      />

      <ContentSwap stateKey={listState} animateHeight={false}>
        {listState === "loading" ? (
          <MemberListSkeleton />
        ) : listState === "error" && presenceError ? (
          <View style={styles.errorNoticeWrap}>
            <ErrorNotice
              title="Couldn't load member locations"
              message={presenceError.message}
              onRetry={refreshPresence}
            />
          </View>
        ) : listState === "empty" ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No members in circle</Text>
          </View>
        ) : (
          <ScrollView
            style={[styles.list, { maxHeight: maxListHeight }]}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            <Collapsible open={!!presenceError}>
              {presenceError ? (
                <View style={styles.inlineError}>
                  <Text style={styles.inlineErrorText} numberOfLines={2}>
                    Couldn’t refresh member locations.
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Retry loading member locations"
                    hitSlop={8}
                    onPress={refreshPresence}
                  >
                    <Text style={styles.inlineErrorRetry}>Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </Collapsible>
          {membersArray.map((m) => {
            const p = presenceMap[m.userId];
            const status = p?.status ?? m.status;
            const trackingStatus = p?.trackingStatus;
            const trackingReason = p?.trackingReason;
            const isStale = p?.isStale ?? false;
            const place = p?.place;
            const duration = p?.durationMinutes ?? 0;
            const since = p?.since ?? m.lastSeenAt;
            const lastSeen = p?.lastSeenAt ?? m.lastSeenAt;
            const paused = isSharingPaused(m, p);
            const batteryPaused =
              p?.batterySharingPaused === true || m.batterySharingPaused === true;
            const speedPaused =
              p?.speedSharingPaused === true || m.speedSharingPaused === true;
            const trackingCopy = describeTrackingStatus(trackingStatus, trackingReason);
            const battery = batteryPaused
              ? null
              : (p?.batteryLevel ?? m.batteryLevel ?? null);
            const isCharging = batteryPaused
              ? false
              : (p?.isCharging ?? m.isCharging);
            let dotColor = presenceColor(status, paused);
            const role = roles[m.userId];
            const isSelf = m.userId === myUserId;

            // Battery subtext (omitted when unknown so there is no blank gap).
            let batteryText: string | null = null;
            if (!paused && batteryPaused) {
              batteryText = "Battery paused";
            } else if (battery != null) {
              batteryText = `${Math.round(battery)}%`;
              if (isCharging) batteryText += " charging";
              else if (battery < 20) batteryText += " low";
            }
            const speedText = !paused && speedPaused ? "Speed paused" : null;

            // Distance from you.
            let distanceText: string | null = null;
            if (myLat != null && myLng != null && m.lat && m.lng) {
              const d = haversineMeters(myLat, myLng, m.lat, m.lng);
              distanceText = d < 1000 ? `${Math.round(d)} m away` : `${(d / 1000).toFixed(1)} km away`;
            }

            // Status headline, optional secondary detail line, and clean dot-joined metadata.
            let statusText: string;
            let statusDetail: string | null = null;
            const metaParts: string[] = [];
            if (paused) {
              statusText = "Sharing paused";
              statusDetail = "Location sharing is off";
              if (batteryText) metaParts.push(batteryText);
              if (distanceText) metaParts.push(distanceText);
              if (lastSeen) metaParts.push(`Last seen ${sinceLabel(lastSeen)}`);
            } else if (!p && checkingPresence) {
              statusText = "Checking location…";
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
            } else if (trackingCopy) {
              dotColor = trackingCopy.stopped ? "#9CA3AF" : dotColor;
              statusText = trackingCopy.title;
              if (!lastSeen && trackingCopy.detail) {
                statusDetail = trackingCopy.detail;
              }
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
              if (lastSeen) metaParts.push(`Last seen ${sinceLabel(lastSeen)}`);
            } else if (isStale || status === "offline") {
              dotColor = "#9CA3AF";
              statusText = "Offline or app closed";
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
              if (lastSeen) metaParts.push(`Last seen ${sinceLabel(lastSeen)}`);
            } else if (status === "at_place" && place) {
              statusText = `At ${place.name}`;
              metaParts.push(`Here for ${formatDuration(duration)}`);
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
            } else if (status === "moving") {
              statusText = "On the move";
              if (since) metaParts.push(`Since ${sinceLabel(since)}`);
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
            } else {
              statusText = "Idle";
              if (since) metaParts.push(`Since ${sinceLabel(since)}`);
              if (batteryText) metaParts.push(batteryText);
              if (speedText) metaParts.push(speedText);
              if (distanceText) metaParts.push(distanceText);
            }

            const metaLine = metaParts.join(" · ");
            const accessibilitySummary = [
              m.displayName,
              statusText,
              statusDetail,
              metaLine,
            ]
              .filter(Boolean)
              .join(". ");

            return (
              <TouchableOpacity
                key={m.userId}
                style={[
                  styles.row,
                  m.userId === selectedUserId && styles.rowSelected,
                ]}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={accessibilitySummary}
                onPress={() => handleRowPress(m.userId)}
              >
                <View style={styles.avatarWrap}>
                  <View style={[styles.avatarRing, { borderColor: dotColor }]}>
                    <ProfileAvatar
                      uri={m.avatarUrl}
                      name={m.displayName ?? m.userId}
                      size={38}
                    />
                  </View>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: dotColor },
                    ]}
                  />
                </View>
                <View style={styles.info}>
                  <View style={styles.nameRow}>
                    <Text style={styles.name} numberOfLines={1}>{m.displayName}</Text>
                    {isSelf && (
                      <Text style={styles.badge}>You</Text>
                    )}
                    {role === "admin" && (
                      <Text style={styles.badgeAdmin}>Admin</Text>
                    )}
                  </View>
                  <Text style={styles.statusText} numberOfLines={1}>{statusText}</Text>
                  {statusDetail ? (
                    <Text style={styles.statusDetail} numberOfLines={1}>
                      {statusDetail}
                    </Text>
                  ) : null}
                  {metaLine ? (
                    <Text style={styles.meta} numberOfLines={2}>
                      {metaLine}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.actions}>
                  <GlassIconButton
                    icon="locate-outline"
                    size={18}
                    tint={GLASS_INK_MUTED}
                    buttonSize={36}
                    wash="none"
                    accessibilityLabel={`Center map on ${m.displayName}`}
                    onPress={() => handleRowPress(m.userId)}
                  />
                  {isAdmin && !isSelf && (
                    <TouchableOpacity
                      style={styles.removeButton}
                      hitSlop={6}
                      accessibilityLabel={`Remove ${m.displayName}`}
                      onPress={() => handleRemove(m)}
                    >
                      <Text style={styles.removeText}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
          </ScrollView>
        )}
      </ContentSwap>
      {/* Remove / Leave confirmation dialog */}
      <GlassDialog
        visible={!!confirmTarget}
        icon={dialogIsSelf ? "log-out-outline" : "person-remove-outline"}
        tone="danger"
        title={dialogIsSelf ? "Leave Circle?" : `Remove ${dialogTarget?.displayName ?? ""}?`}
        message={
          dialogIsSelf
            ? "You will no longer see this circle's members on the map."
            : "This member will be removed from the circle."
        }
        confirmLabel={dialogIsSelf ? "Leave" : "Remove"}
        cancelLabel="Cancel"
        loading={removing}
        error={removeError}
        onConfirm={handleDialogConfirm}
        onCancel={handleDialogCancel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexShrink: 1,
  },
  list: {
    flexShrink: 1,
    flexGrow: 0,
  },
  listContent: {
    paddingTop: 4,
    paddingBottom: 24,
    alignItems: "stretch",
    gap: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "#F6F4FA",
    borderRadius: 14,
    marginHorizontal: 16,
  },
  rowSelected: {
    backgroundColor: "#EFE9FD",
    borderWidth: 1,
    borderColor: "rgba(124, 58, 237, 0.25)",
  },
  avatarWrap: {
    position: "relative",
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  statusDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 13,
    height: 13,
    borderRadius: 6.5,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  info: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  name: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  badge: {
    fontSize: 10,
    fontWeight: "700",
    color: GLASS_PURPLE,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  badgeAdmin: {
    fontSize: 10,
    fontWeight: "700",
    color: "#0B5FFF",
    backgroundColor: "rgba(11, 95, 255, 0.12)",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_INK,
    marginTop: 2,
  },
  statusDetail: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  meta: {
    fontSize: 12,
    lineHeight: 16,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  actions: {
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginLeft: 8,
    minWidth: 52,
  },
  removeButton: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
  },
  removeText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: GLASS_RED,
  },
  empty: {
    alignItems: "center",
    paddingVertical: 40,
    gap: 8,
  },
  emptyText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  errorNoticeWrap: {
    marginHorizontal: 16,
    marginVertical: 12,
    height: 220,
  },
  skeletonList: {
    paddingVertical: 16,
    alignItems: "stretch",
    gap: 8,
  },
  skeletonGap: {
    marginTop: 6,
  },
  inlineError: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    alignSelf: "stretch",
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  inlineErrorRetry: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_RED,
  },
});

MembersSheet.displayName = "MembersSheet";
