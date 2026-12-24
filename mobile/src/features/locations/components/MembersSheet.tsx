import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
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
import { formatDuration, sinceLabel } from "@/features/locations/utils/geo";
import { isSharingPaused } from "@/features/locations/utils/sharing";
import { describeTrackingStatus } from "@/features/locations/utils/trackingStatus";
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
    lat: number;
    lng: number;
    batteryLevel: number | null;
    isCharging: boolean;
    lastSeenAt: string;
    status?: string;
    sharingPaused?: boolean;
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
      } else {
        await removeMember(circleId, dialogTarget.userId);
      }
      removeMemberStore(dialogTarget.userId);
      setConfirmTarget(null);
      if (dialogIsSelf) {
        onClose();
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
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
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
            const trackingCopy = describeTrackingStatus(trackingStatus, trackingReason);
            const battery = p?.batteryLevel ?? m.batteryLevel ?? null;
            const isCharging = p?.isCharging ?? m.isCharging;
            let dotColor = presenceColor(status, paused);
            const role = roles[m.userId];
            const isSelf = m.userId === myUserId;

            // Status line text.
            let statusText: string;
            let statusSub: string;
            if (paused) {
              statusText = "Sharing paused";
              statusSub = lastSeen
                ? `Location sharing is off · Last seen ${sinceLabel(lastSeen)}`
                : "Location sharing is off";
            } else if (!p && checkingPresence) {
              statusText = "Checking location…";
              statusSub = battery != null ? `${Math.round(battery)}%` : "\u00A0";
            } else if (trackingCopy) {
              dotColor = trackingCopy.stopped ? "#9CA3AF" : dotColor;
              statusText = trackingCopy.title;
              statusSub = lastSeen
                ? `Last seen ${sinceLabel(lastSeen)}`
                : trackingCopy.detail;
            } else if (isStale || status === "offline") {
              dotColor = "#9CA3AF";
              statusText = "Offline or app closed";
              statusSub = lastSeen ? `Last seen ${sinceLabel(lastSeen)}` : "\u00A0";
            } else if (status === "at_place" && place) {
              statusText = `At ${place.name}`;
              statusSub = `Here for ${formatDuration(duration)}`;
            } else if (status === "moving") {
              statusText = "On the move";
              statusSub = since ? `Since ${sinceLabel(since)}` : "\u00A0";
            } else {
              statusText = "Idle";
              statusSub = since ? `Since ${sinceLabel(since)}` : "\u00A0";
            }

            // Battery subtext.
            let batteryText: string;
            if (battery != null) {
              batteryText = `${Math.round(battery)}%`;
              if (isCharging) batteryText += " · charging";
              else if (battery < 20) batteryText += " · low";
            } else {
              batteryText = "\u00A0";
            }

            // Distance from you.
            let distanceText: string | null = null;
            if (myLat != null && myLng != null && m.lat && m.lng) {
              const d = haversineMeters(myLat, myLng, m.lat, m.lng);
              distanceText = d < 1000 ? `${Math.round(d)} m away` : `${(d / 1000).toFixed(1)} km away`;
            }

            return (
              <TouchableOpacity
                key={m.userId}
                style={[
                  styles.row,
                  m.userId === selectedUserId && styles.rowSelected,
                ]}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${m.displayName}, ${statusText}. ${statusSub}`}
                onPress={() => handleRowPress(m.userId)}
              >
                <View style={styles.avatarWrap}>
                  <View style={styles.avatarRing}>
                    <View style={[styles.avatar, { borderColor: dotColor }]}>
                      <Text style={styles.avatarText}>
                        {(m.displayName ?? m.userId ?? "?").charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: dotColor },
                      ]}
                    />
                  </View>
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
                  <View style={styles.metaRow}>
                    <Text style={styles.meta} numberOfLines={1}>{batteryText}</Text>
                    {distanceText && (
                      <Text style={styles.meta} numberOfLines={1}>· {distanceText}</Text>
                    )}
                    <Text style={styles.meta} numberOfLines={1}>{statusSub}</Text>
                  </View>
                </View>
                <View style={styles.actions}>
                  <GlassIconButton
                    icon="locate-outline"
                    size={18}
                    tint={GLASS_INK_MUTED}
                    buttonSize={40}
                    wash="none"
                    accessibilityLabel={`Center map on ${m.displayName}`}
                    onPress={() => handleRowPress(m.userId)}
                  />
                  {isAdmin && !isSelf && (
                    <TouchableOpacity
                      style={styles.removeButton}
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
  container: {},
  list: {
    paddingVertical: 8,
  },
  listContent: {
    paddingVertical: 8,
    alignItems: "center",
    gap: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "rgba(255,255,255,0.5)",
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 8,
  },
  rowSelected: {
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  avatarWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRing: {
    position: "relative",
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2.5,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  avatar: {
    width: 39,
    height: 39,
    borderRadius: 19.5,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: GLASS_PURPLE,
  },
  avatarText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 15,
  },
  statusDot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 10,
    height: 10,
    borderRadius: 5,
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
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    marginTop: 2,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  meta: {
    flexShrink: 1,
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  actions: {
    alignItems: "flex-end",
    gap: 8,
  },
  removeButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  removeText: {
    fontSize: 11,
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
