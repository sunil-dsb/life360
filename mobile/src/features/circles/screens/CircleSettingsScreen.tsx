import { useRouter } from "expo-router";
import { useState, useEffect, useCallback } from "react";
import {
  ActivityIndicator,
  Share,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
  StatusBar,
  ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import QRCode from "react-native-qrcode-svg";
import * as Clipboard from "expo-clipboard";

import {
  SolidSurface,
  GlassTextField,
  GlassButton,
  GlassIconButton,
  hideDialog,
  showDialog,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_DIVIDER,
  GLASS_RADIUS_MD,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  deleteCircle,
  getCircle,
  getFallbackCircleId,
  leaveCircle,
  removeMember,
  renameCircle,
  updateCircleIcon,
} from "@/features/circles/services/circles";
import {
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import { CircleIconPicker } from "@/features/circles/components/CircleIconPicker";
import {
  buildInviteUrl,
  createCircleInvite,
  getCircleInvite,
  inviteStatus,
  revokeCircleInvite,
  type CircleInvite,
} from "@/features/circles/services/invites";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { signOutUser } from "@/features/auth/services/auth";
import { applySharingPaused } from "@/features/locations/services/sharing";
import { getCircleId, getSharingPaused, setCircleId } from "@/lib/db";
import { useAuthStore } from "@/features/auth/store/authStore";
import { getCurrentUserId } from "@/lib/supabase";

type Member = {
  userId: string;
  role: "admin" | "member";
  joinedAt: string;
  displayName?: string | null;
  lastLat?: number | null;
  lastLng?: number | null;
};

function EmptyMembers() {
  return (
    <View style={styles.emptyMembers}>
      <Text style={styles.emptyText}>No other members yet.</Text>
    </View>
  );
}

type MemberRowProps = {
  item: Member;
  isAdmin: boolean;
  userId: string | null;
  onRemove: (m: Member) => void;
};

function MemberRow({
  item,
  isAdmin,
  userId,
  onRemove,
}: MemberRowProps) {
  const isSelf = item.userId === userId;
  const roleBadgeColor = item.role === "admin" ? "rgba(11, 95, 255, 0.12)" : GLASS_PURPLE;
  const roleBadgeTextColor =
    item.role === "admin" ? "#0B5FFF" : GLASS_PURPLE;

  return (
    <SolidSurface style={styles.cardMember} washColor="#FFFFFF" shadowless>
      <View style={styles.memberRowInner}>
        <View style={styles.avatarWrap}>
          <View style={styles.avatarRing}>
            <View style={[styles.avatar, { backgroundColor: GLASS_PURPLE }]}>
              <Text style={styles.initial}>
                {(item.displayName ?? item.userId ?? "?").charAt(0).toUpperCase()}
              </Text>
            </View>
            {isSelf && <View style={styles.selfDot} />}
          </View>
        </View>
        <View style={styles.memberInfo}>
          <View style={styles.nameRow2}>
            <Text style={styles.memberName}>
              {item.displayName ?? item.userId ?? "Unknown"}
            </Text>
            {isSelf && (
              <Text style={styles.badge}>You</Text>
            )}
            {item.role === "admin" && (
              <Text
                style={[
                  styles.badge,
                  {
                    backgroundColor: roleBadgeColor,
                    color: roleBadgeTextColor,
                  },
                ]}
              >
                Admin
              </Text>
            )}
          </View>
          <Text style={styles.roleText}>
            {item.role === "admin" ? "Admin" : "Member"}
          </Text>
        </View>
        <View style={styles.memberActions}>
          {(isAdmin || item.userId === userId) && (
            <GlassIconButton
              icon="trash-outline"
              size={18}
              tint={GLASS_RED}
              wash="none"
              buttonSize={36}
              accessibilityLabel={`Remove ${item.displayName ?? item.userId}`}
              onPress={() => onRemove(item)}
            />
          )}
        </View>
      </View>
    </SolidSurface>
  );
}

type CircleData = {
  id: string;
  name: string;
  inviteCode: string;
  icon: CircleIcon;
  members: Member[];
  callerRole?: string | null;
};

export default function CircleSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [circle, setCircle] = useState<CircleData | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [editingIcon, setEditingIcon] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  const [copiedLink, setCopiedLink] = useState<"link" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [savingCircle, setSavingCircle] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sharingPaused, setSharingPausedState] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);

  const isAdmin = myRole === "admin";

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [savedCircleId, savedUserId, paused] = await Promise.all([
        getCircleId(),
        getCurrentUserId(),
        getSharingPaused().catch(() => false),
      ]);
      if (cancelled) return;
      if (savedUserId) setUserId(savedUserId);
      setSharingPausedState(paused);
      setError(null);
      if (!savedCircleId) {
        setLoading(false);
        return;
      }
      try {
        const data = await getCircle(savedCircleId);
        if (cancelled) return;
        if (!data) {
          setError("Circle not found.");
          return;
        }
        setCircle(data);
        setMyRole((data.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
        setNameDraft(data.name);
        try {
          const latestInvite = await getCircleInvite(data.id);
          if (!cancelled) setInvite(latestInvite);
        } catch {
          if (!cancelled) setInvite(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load circle settings.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const members = circle?.members ?? [];

  const handleToggleSharing = async (share: boolean) => {
    const paused = !share;
    setAccountBusy(true);
    setSharingPausedState(paused);
    try {
      await applySharingPaused(paused, userId);
    } catch (e) {
      setSharingPausedState(!paused);
      setError(e instanceof Error ? e.message : "Could not update sharing.");
    } finally {
      setAccountBusy(false);
    }
  };

  const handleSignOutPress = () => {
    showDialog({
      tone: "danger",
      icon: "log-out-outline",
      title: "Sign out?",
      message:
        "You will need to sign in again. Location sharing from this device will stop.",
      confirmLabel: "Sign out",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await signOutUser();
        hideDialog();
        router.replace("/");
      },
    });
  };

  const activeInviteCode =
    invite && inviteStatus(invite) === "active" ? invite.code : null;

  const handleCopyInvite = async () => {
    if (!activeInviteCode) return;
    try {
      await Clipboard.setStringAsync(activeInviteCode);
    } catch {
      // clipboard write failed silently
    }
    showDialog({
      tone: "default",
      icon: "checkmark-circle-outline",
      title: "Invite Code",
      message: "The invite code has been copied to your clipboard.",
      children: (
        <View style={styles.dialogCodeContainer}>
          <Text style={styles.dialogCode}>{activeInviteCode}</Text>
        </View>
      ),
      confirmLabel: "OK",
    });
  };

  const handleRevokeInvite = () => {
    if (!invite) return;
    const targetInviteId = invite.id;
    showDialog({
      tone: "danger",
      icon: "trash-outline",
      title: "Revoke invite?",
      message: "Its link, code, and QR code will stop working immediately.",
      confirmLabel: "Revoke invite",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await revokeCircleInvite(targetInviteId);
        setInvite((curr) =>
          curr && curr.id === targetInviteId
            ? { ...curr, revokedAt: new Date().toISOString() }
            : curr
        );
      },
    });
  };

  const handleRename = async () => {
    if (!circle?.id || !userId || !nameDraft.trim()) return;
    setSavingCircle(true);
    try {
      const updated = await renameCircle(circle.id, nameDraft.trim());
      setCircle((c) => (c ? { ...c, name: updated.name } : c));
      setNameDraft(updated.name);
      setEditingName(false);
    } catch (e) {
      showDialog({
        tone: "default",
        icon: "alert-circle-outline",
        title: "Rename failed",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
      });
    } finally {
      setSavingCircle(false);
    }
  };

  const handleSelectIcon = async (nextIcon: CircleIcon) => {
    if (!circle?.id || !userId || !isAdmin || savingCircle) return;
    if (nextIcon === circle.icon) {
      setEditingIcon(false);
      return;
    }
    const previousIcon = circle.icon;
    setCircle((c) => (c ? { ...c, icon: nextIcon } : c));
    setEditingIcon(false);
    setSavingCircle(true);
    try {
      const updated = await updateCircleIcon(circle.id, nextIcon);
      setCircle((c) => (c ? { ...c, icon: updated.icon } : c));
    } catch (e) {
      setCircle((c) => (c ? { ...c, icon: previousIcon } : c));
      showDialog({
        tone: "default",
        icon: "alert-circle-outline",
        title: "Icon update failed",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
      });
    } finally {
      setSavingCircle(false);
    }
  };

  const handleDeleteCircle = () => {
    if (!circle?.id || !userId || !isAdmin) return;
    const targetId = circle.id;
    const targetName = circle.name;

    showDialog({
      tone: "danger",
      icon: "trash-outline",
      title: "Delete Circle?",
      message: `This permanently deletes "${targetName}" and all of its places for every member.`,
      confirmLabel: "Delete Circle",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await deleteCircle(targetId);
        const nextId = await getFallbackCircleId(targetId).catch(() => null);
        await setCircleId(nextId);
        setActiveCircleId(nextId);
        hideDialog();
        router.replace(nextId ? "/map" : "/");
      },
    });
  };

  const handleRemoveMember = useCallback(
    (member: Member) => {
      if (!circle?.id || !userId) return;
      const isSelf = member.userId === userId;
      const isAdminReq = isAdmin || isSelf;
      if (!isAdminReq) return;

      showDialog({
        tone: "danger",
        icon: isSelf ? "log-out-outline" : "person-remove-outline",
        title: isSelf ? "Leave Circle?" : `Remove ${member.displayName ?? member.userId}?`,
        message: isSelf
          ? "You will no longer see this circle's members on the map."
          : "This member will be removed from the circle.",
        confirmLabel: isSelf ? "Leave" : "Remove",
        cancelLabel: "Cancel",
        onConfirm: async () => {
          if (isSelf) {
            await leaveCircle(circle!.id);
            await setCircleId(null);
            setActiveCircleId(null);
            hideDialog();
            router.replace("/");
          } else {
            await removeMember(circle!.id, member.userId);
            setCircle((c) =>
              c
                ? {
                    ...c,
                    members: c.members.filter((m) => m.userId !== member.userId),
                  }
                : c
            );
          }
        },
      });
    },
    [circle, router, setActiveCircleId, userId, isAdmin]
  );

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={GLASS_PURPLE} />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.errorContainer}>
        <ErrorNotice
          title="Couldn't load circle settings"
          message={error}
          onRetry={() => {
            setLoading(true);
            setError(null);
            setReloadTick((t) => t + 1);
          }}
        />
      </View>
    );
  }
  if (!circle) return null;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
      {/* Circle identity: icon + name */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Circle</Text>
      </View>

      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <View style={styles.cardInner}>
          <View style={styles.identityRow}>
            {isAdmin ? (
              <TouchableOpacity
                style={styles.circleIconAvatar}
                activeOpacity={0.75}
                disabled={savingCircle}
                accessibilityRole="button"
                accessibilityLabel={editingIcon ? "Close icon picker" : "Change circle icon"}
                onPress={() => {
                  setEditingIcon((v) => !v);
                  setEditingName(false);
                }}
              >
                <Ionicons
                  name={normalizeCircleIcon(circle.icon)}
                  size={26}
                  color={GLASS_PURPLE}
                />
                <View style={styles.iconEditCorner}>
                  <Feather
                    name={editingIcon ? "x" : "edit-2"}
                    size={11}
                    color="#FFFFFF"
                  />
                </View>
              </TouchableOpacity>
            ) : (
              <View style={styles.circleIconAvatar}>
                <Ionicons
                  name={normalizeCircleIcon(circle.icon)}
                  size={26}
                  color={GLASS_PURPLE}
                />
              </View>
            )}

            <View style={styles.identityTextWrap}>
              <Text style={styles.identityName} numberOfLines={1}>
                {circle.name}
              </Text>
              <Text style={styles.identityMeta}>
                {members.length === 1 ? "1 member" : `${members.length} members`}
              </Text>
            </View>

            {isAdmin && !editingName && (
              <TouchableOpacity
                style={styles.editPillButton}
                activeOpacity={0.75}
                disabled={savingCircle}
                accessibilityRole="button"
                accessibilityLabel="Rename circle"
                onPress={() => {
                  setNameDraft(circle.name);
                  setEditingIcon(false);
                  setEditingName(true);
                }}
              >
                <Feather name="edit-2" size={14} color={GLASS_PURPLE} />
                <Text style={styles.editPillText}>Edit</Text>
              </TouchableOpacity>
            )}
          </View>

          {isAdmin && editingIcon && (
            <>
              <View style={styles.divider} />
              <View style={styles.inlineEditor}>
                <Text style={styles.editorCaption}>Choose an icon</Text>
                <CircleIconPicker
                  value={normalizeCircleIcon(circle.icon)}
                  onSelect={(nextIcon) => void handleSelectIcon(nextIcon)}
                  disabled={savingCircle}
                />
              </View>
            </>
          )}

          {isAdmin && editingName && (
            <>
              <View style={styles.divider} />
              <View style={styles.inlineEditor}>
                <GlassTextField
                  label="Circle name"
                  value={nameDraft}
                  onChangeText={setNameDraft}
                  placeholder={circle.name}
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={handleRename}
                  maxLength={50}
                />
                <View style={styles.nameActions}>
                  <GlassButton
                    variant="primary"
                    onPress={handleRename}
                    disabled={savingCircle || !nameDraft.trim()}
                    loading={savingCircle}
                    fullWidth={false}
                    height={42}
                    radius={GLASS_RADIUS_MD}
                    style={styles.nameActionBtn}
                  >
                    Save
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    onPress={() => {
                      setNameDraft(circle.name);
                      setEditingName(false);
                    }}
                    disabled={savingCircle}
                    fullWidth={false}
                    height={42}
                    radius={GLASS_RADIUS_MD}
                    style={[styles.nameActionBtn, styles.cancelActionBtn]}
                  >
                    Cancel
                  </GlassButton>
                </View>
              </View>
            </>
          )}
        </View>
      </SolidSurface>

      {/* Members */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Members ({members.length})</Text>
      </View>
      {members.length === 0 ? (
        <EmptyMembers />
      ) : (
        members.map((item) => (
          <MemberRow
            key={item.userId}
              item={item}
              isAdmin={isAdmin}
              userId={userId}
              onRemove={handleRemoveMember}
            />
          )
        ))
      }

      {/* Invite: QR code, link, and code */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Invite people</Text>
      </View>
      <SolidSurface style={styles.cardInvite} washColor="#FFFFFF" shadowless>
        <View style={styles.inviteCardInner}>
          {loading || invite === null ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={GLASS_PURPLE} />
            </View>
          ) : inviteStatus(invite) === "active" ? (
            <>
              <QRCode
                value={buildInviteUrl(invite.token)}
                size={150}
                backgroundColor="#FFFFFF"
                color="#240047"
              />
              <View style={styles.inviteActions}>
                <View style={styles.inviteCodeChip}>
                  <Text style={styles.inviteCodeLabel}>CODE</Text>
                  <Text style={styles.inviteCode}>{invite.code}</Text>
                  <GlassIconButton
                    icon="copy-outline"
                    size={16}
                    tint={GLASS_PURPLE}
                    wash="none"
                    buttonSize={32}
                    accessibilityLabel="Copy invite code"
                    onPress={handleCopyInvite}
                  />
                </View>
                <Text style={styles.inviteExpiry}>
                  Expires {new Date(invite.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                </Text>
                <GlassButton
                  variant="primary"
                  icon="share-social-outline"
                  onPress={() => {
                    void Share.share({
                      title: `Join "${circle?.name}"`,
                      message: `Join my SafeCordon circle "${circle?.name}": ${buildInviteUrl(invite.token)}\nOr open SafeCordon and enter code ${invite.code}.`,
                    });
                  }}
                  fullWidth
                  height={44}
                  radius={GLASS_RADIUS_MD}
                  accessibilityLabel="Share invite link"
                >
                  Share invite link
                </GlassButton>
                <View style={styles.inviteActionRow}>
                  <GlassButton
                    variant="secondary"
                    icon={copiedLink === "link" ? "checkmark" : "link-outline"}
                    onPress={() => {
                      void Clipboard.setStringAsync(buildInviteUrl(invite.token));
                      setCopiedLink("link");
                      setTimeout(() => setCopiedLink(null), 2000);
                    }}
                    style={{ flex: 1 }}
                    fullWidth={false}
                    height={44}
                    radius={GLASS_RADIUS_MD}
                    accessibilityLabel="Copy invite link"
                  >
                    {copiedLink === "link" ? "Link copied" : "Copy link"}
                  </GlassButton>
                  {isAdmin && (
                    <GlassButton
                      variant="danger"
                      icon="trash-outline"
                      onPress={handleRevokeInvite}
                      style={{ flex: 1 }}
                      fullWidth={false}
                      height={44}
                      radius={GLASS_RADIUS_MD}
                      accessibilityLabel="Revoke invite"
                    >
                      Revoke invite
                    </GlassButton>
                  )}
                </View>
              </View>
            </>
          ) : isAdmin ? (
            <>
              <View style={styles.inviteEmpty}>
                <Ionicons name="link-outline" size={28} color={GLASS_INK_MUTED} />
                <Text style={styles.inviteEmptyText}>
                  No active invite. Tap Generate to create a link, code, and QR code.
                </Text>
                <GlassButton
                  variant="primary"
                  icon="add-outline"
                  onPress={() => {
                    setGenerating(true);
                    createCircleInvite(circle.id)
                      .then((latest) => {
                        setInvite(latest);
                        setCircle((c) => (c ? { ...c, inviteCode: latest.code } : c));
                      })
                      .catch((e) => {
                        setError(e instanceof Error ? e.message : "Could not create invite.");
                      })
                      .finally(() => setGenerating(false));
                  }}
                  fullWidth={false}
                  height={44}
                  radius={GLASS_RADIUS_MD}
                  loading={generating}
                  disabled={generating}
                  accessibilityLabel="Generate invite link"
                >
                  Generate invite
                </GlassButton>
              </View>
            </>
          ) : (
            <>
              <View style={styles.inviteEmpty}>
                <Ionicons name="ban-outline" size={28} color={GLASS_RED} />
                <Text style={styles.inviteEmptyText}>
                  The invite was revoked by an admin. Ask for a fresh link.
                </Text>
              </View>
            </>
          )}
        </View>
      </SolidSurface>
      {/* Location sharing privacy toggle */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Location sharing</Text>
      </View>
      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <View style={styles.accountCardInner}>
          <View style={styles.accountRow}>
            <View style={styles.accountTextWrap}>
              <Text style={styles.accountTitle}>Share my location</Text>
              <Text style={styles.accountDesc}>
                When off, this device stops sending your location and your circle will
                see you as offline.
              </Text>
            </View>
            <Switch
              value={!sharingPaused}
              onValueChange={(share) => void handleToggleSharing(share)}
              disabled={accountBusy}
              trackColor={{ false: "rgba(26, 26, 30, 0.25)", true: GLASS_PURPLE }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Share my location"
            />
          </View>
        </View>
      </SolidSurface>

      {/* Join another circle */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>More circles</Text>
      </View>
      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <GlassButton
          variant="secondary"
          onPress={() => router.push("/join-circle")}
          fullWidth
          height={48}
          radius={GLASS_RADIUS_MD}
          accessibilityLabel="Join another circle"
        >
          <View style={styles.addRow}>
            <Ionicons name="people-outline" size={18} color={GLASS_PURPLE} />
            <Text style={styles.addText}>Join another circle</Text>
          </View>
        </GlassButton>
      </SolidSurface>

      {/* Danger zone: leave or delete */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Danger zone</Text>
      </View>
      <SolidSurface style={isAdmin ? styles.cardDangerAction : styles.cardLeave} washColor="#FFFFFF" shadowless>
        <GlassButton
          variant="secondary"
          onPress={() => {
            if (!circle?.id || !userId) return;
            showDialog({
              tone: "danger",
              icon: "log-out-outline",
              title: "Leave Circle?",
              message: "You won't see this circle's members on the map anymore.",
              confirmLabel: "Leave Circle",
              cancelLabel: "Cancel",
              onConfirm: async () => {
                await leaveCircle(circle.id);
                await setCircleId(null);
                setActiveCircleId(null);
                hideDialog();
                router.replace("/");
              },
            });
          }}
          fullWidth
          height={48}
          radius={GLASS_RADIUS_MD}
        >
          <View style={styles.leaveRow}>
            <Ionicons name="log-out-outline" size={18} color={GLASS_RED} />
            <Text style={styles.leaveText}>Leave Circle</Text>
          </View>
        </GlassButton>
      </SolidSurface>

      {isAdmin && (
        <SolidSurface style={styles.cardLeave} washColor="#FFFFFF" shadowless>
          <GlassButton
            variant="danger"
            icon="trash-outline"
            onPress={handleDeleteCircle}
            disabled={savingCircle}
            fullWidth
            height={48}
            radius={GLASS_RADIUS_MD}
            accessibilityLabel="Delete circle"
          >
            Delete Circle
          </GlassButton>
        </SolidSurface>
      )}

      {/* Account: sign out */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Account</Text>
      </View>
      <SolidSurface style={styles.cardAccount} washColor="#FFFFFF" shadowless>
        <GlassButton
          variant="secondary"
          onPress={handleSignOutPress}
          disabled={accountBusy}
          fullWidth
          height={48}
          radius={GLASS_RADIUS_MD}
        >
          <View style={styles.leaveRow}>
            <Ionicons name="log-out-outline" size={18} color={GLASS_RED} />
            <Text style={styles.leaveText}>Sign out</Text>
          </View>
        </GlassButton>
      </SolidSurface>
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingTop: 12,
  },
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  errorContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  errorText: {
    fontSize: 15,
    color: GLASS_RED,
    textAlign: "center",
  },
  sectionLabel: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  addText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  cardInner: {
    padding: 16,
  },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  circleIconAvatar: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    position: "relative",
  },
  iconEditCorner: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  identityTextWrap: {
    flex: 1,
    gap: 2,
  },
  identityName: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  identityMeta: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
  },
  editPillButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  editPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  inlineEditor: {
    gap: 8,
  },
  editorCaption: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  nameActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  nameActionBtn: {
    flex: 1,
  },
  cancelActionBtn: {
    borderWidth: 1,
    borderColor: "rgba(26, 26, 30, 0.12)",
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginVertical: 14,
  },
  cardInvite: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  inviteCardInner: {
    padding: 16,
    alignItems: "center",
    gap: 12,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
  },
  inviteActions: {
    width: "100%",
    gap: 10,
  },
  inviteCodeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255, 255, 255, 0.50)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: GLASS_RADIUS_MD,
    maxWidth: 260,
    alignSelf: "center",
  },
  inviteCodeLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
    color: GLASS_INK_MUTED,
  },
  inviteCode: {
    fontSize: 20,
    fontWeight: "700",
    color: GLASS_INK,
    letterSpacing: 3,
    fontFamily: "monospace",
  },
  inviteExpiry: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  inviteActionRow: {
    flexDirection: "row",
    gap: 8,
    width: "100%",
  },
  inviteEmpty: {
    alignItems: "center",
    gap: 10,
    paddingVertical: 24,
  },
  inviteEmptyText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  cardMember: {
    marginHorizontal: 16,
    marginBottom: 8,
    overflow: "hidden",
  },
  cardDangerAction: {
    marginHorizontal: 16,
    marginBottom: 10,
    overflow: "hidden",
  },
  cardLeave: {
    marginHorizontal: 16,
    marginBottom: 24,
    overflow: "hidden",
  },
  cardAccount: {
    marginHorizontal: 16,
    marginBottom: 24,
    overflow: "hidden",
  },
  accountCardInner: {
    padding: 12,
    gap: 12,
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  accountTextWrap: {
    flex: 1,
  },
  accountTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  accountDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  memberRowInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
  },
  avatarWrap: {
    alignItems: "center",
  },
  avatarRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2.5,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    borderColor: "#FFFFFF",
  },
  avatar: {
    width: 39,
    height: 39,
    borderRadius: 19.5,
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  initial: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 15,
  },
  selfDot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  memberInfo: {
    flex: 1,
    marginHorizontal: 12,
  },
  nameRow2: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  memberName: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  badge: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  roleText: {
    fontSize: 12,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  memberActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  separator: {
    height: 1,
    backgroundColor: GLASS_DIVIDER,
    marginHorizontal: 16,
  },
  emptyMembers: {
    paddingVertical: 24,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  leaveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    justifyContent: "center",
  },
  leaveText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_RED,
  },
  dialogCodeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255,255,255,0.5)",
    padding: 12,
    borderRadius: 10,
    marginTop: 12,
    width: "100%",
    justifyContent: "center",
  },
  dialogCode: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
    letterSpacing: 1,
    fontFamily: "monospace",
  },
  modalCard: {
    padding: 24,
    alignItems: "center",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111",
    marginBottom: 8,
    textAlign: "center",
  },
  modalHint: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginBottom: 16,
    lineHeight: 20,
  },
  modalCodeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255, 255, 255, 0.60)",
    padding: 12,
    borderRadius: 10,
    marginBottom: 20,
  },
  modalCode: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
    letterSpacing: 1,
    fontFamily: "monospace",
  },
  modalClose: {
    marginTop: 8,
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
});
