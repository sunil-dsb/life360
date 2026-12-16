import { useRouter } from "expo-router";
import { useState, useEffect, useCallback } from "react";
import {
  ActivityIndicator,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
  StatusBar,
  ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import QRCode from "react-native-qrcode-svg";
import * as Clipboard from "expo-clipboard";

import {
  GlassDialog,
  SolidSurface,
  GlassTextField,
  GlassButton,
  GlassIconButton,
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
  getCircle,
  renameCircle,
  setMemberRole,
  removeMember,
  leaveCircle,
} from "@/features/circles/services/circles";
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
  saving: boolean;
  userId: string | null;
  memberCount: number;
  onToggleRole: (m: Member) => void;
  onRemove: (m: Member) => void;
};

function MemberRow({
  item,
  isAdmin,
  saving,
  userId,
  memberCount,
  onToggleRole,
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
          {isAdmin && item.role === "admin" && memberCount > 1 && (
            <GlassButton
              variant="secondary"
              onPress={() => onToggleRole(item)}
              disabled={saving}
              fullWidth={false}
              height={32}
              radius={GLASS_RADIUS_MD}
            >
              Member
            </GlassButton>
          )}
          {isAdmin && item.role === "member" && (
            <GlassButton
              variant="secondary"
              onPress={() => onToggleRole(item)}
              disabled={saving}
              fullWidth={false}
              height={32}
              radius={GLASS_RADIUS_MD}
            >
              Admin
            </GlassButton>
          )}
          {(isAdmin || item.userId === userId) && (
            <GlassIconButton
              icon="trash-outline"
              size={18}
              tint={GLASS_RED}
              wash="none"
              buttonSize={36}
              accessibilityLabel={`Remove ${item.displayName ?? item.userId}`}
              disabled={saving}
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
  members: Member[];
  callerRole?: string | null;
};

export default function CircleSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [circle, setCircle] = useState<CircleData | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  const [copiedLink, setCopiedLink] = useState<"link" | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sharingPaused, setSharingPausedState] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);

  type DialogState = {
    type: "info" | "danger";
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    message?: string;
    children?: React.ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    error?: string;
    loading?: boolean;
    onConfirm?: () => void;
    onCancel?: () => void;
  } | null;
  const [dialog, setDialog] = useState<DialogState>(null);

  const isAdmin = myRole === "admin";

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    const savedCircleId = await getCircleId();
    const savedUserId = await getCurrentUserId();
    if (savedUserId) setUserId(savedUserId);
    setSharingPausedState(await getSharingPaused().catch(() => false));
    if (!savedCircleId) {
      setLoading(false);
      return;
    }
    try {
      const data = await getCircle(savedCircleId);
      if (!data) {
        setError("Circle not found.");
        setLoading(false);
        return;
      }
      setCircle(data);
      setMyRole((data.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
      setNameDraft(data.name);
      // Best effort: the invite drives the code/expiry display and the sheet.
      try {
        setInvite(await getCircleInvite(data.id));
      } catch {
        setInvite(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load circle settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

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
    const doSignOut = async () => {
      setDialog((d) => (d ? { ...d, loading: true, error: undefined } : d));
      try {
        await signOutUser();
        setDialog(null);
        router.replace("/");
      } catch (e) {
        setDialog((d) =>
          d
            ? {
                ...d,
                loading: false,
                error: e instanceof Error ? e.message : String(e),
              }
            : d
        );
      }
    };
    setDialog({
      type: "danger",
      icon: "log-out-outline",
      title: "Sign out?",
      message:
        "You will need to sign in again. Location sharing from this device will stop.",
      confirmLabel: "Sign out",
      cancelLabel: "Cancel",
      onConfirm: doSignOut,
      onCancel: () => setDialog(null),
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
    setDialog({
      type: "info",
      icon: "checkmark-circle-outline",
      title: "Invite Code",
      message: "The invite code has been copied to your clipboard.",
      children: (
        <View style={styles.dialogCodeContainer}>
          <Text style={styles.dialogCode}>{activeInviteCode}</Text>
        </View>
      ),
      confirmLabel: "OK",
      onConfirm: () => setDialog(null),
      onCancel: () => setDialog(null),
    });
  };

  const handleRevokeInvite = async () => {
    if (!invite) return;
    setRevoking(true);
    setError(null);
    try {
      await revokeCircleInvite(invite.id);
      const revoked = { ...invite, revokedAt: new Date().toISOString() };
      setInvite(revoked);
      setConfirmRevoke(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke invite.");
    } finally {
      setRevoking(false);
    }
  };

  const handleRename = async () => {
    if (!circle?.id || !userId || !nameDraft.trim()) return;
    setSaving(true);
    try {
      await renameCircle(circle.id, nameDraft.trim());
      setCircle((c) => (c ? { ...c, name: nameDraft.trim() } : c));
      setEditingName(false);
    } catch (e) {
      setDialog({
        type: "info",
        icon: "alert-circle-outline",
        title: "Rename failed",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
        onConfirm: () => setDialog(null),
        onCancel: () => setDialog(null),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRole = async (member: Member) => {
    if (!circle?.id || !userId || !isAdmin) return;
    const nextRole: "admin" | "member" = member.role === "admin" ? "member" : "admin";
    setSaving(true);
    try {
      await setMemberRole(circle.id, member.userId, nextRole);
      setCircle((c) =>
        c
          ? {
              ...c,
              members: c.members.map((m) =>
                m.userId === member.userId ? { ...m, role: nextRole } : m
              ),
            }
          : c
      );
    } catch (e) {
      setDialog({
        type: "info",
        icon: "alert-circle-outline",
        title: "Role change failed",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
        onConfirm: () => setDialog(null),
        onCancel: () => setDialog(null),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveMember = useCallback(
    (member: Member) => {
      if (!circle?.id || !userId) return;
      const isSelf = member.userId === userId;
      const isAdminReq = isAdmin || isSelf;
      if (!isAdminReq) return;

      const doRemove = async () => {
        setDialog((d) => (d ? { ...d, loading: true, error: undefined } : d));
        try {
          if (isSelf) {
            await leaveCircle(circle!.id);
            await setCircleId(null);
            setActiveCircleId(null);
            setDialog(null);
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
            setDialog(null);
          }
        } catch (e) {
          setDialog((d) =>
            d
              ? {
                  ...d,
                  loading: false,
                  error: e instanceof Error ? e.message : String(e),
                }
              : d
          );
        }
      };

      setDialog({
        type: "danger",
        icon: isSelf ? "log-out-outline" : "person-remove-outline",
        title: isSelf ? "Leave Circle?" : `Remove ${member.displayName ?? member.userId}?`,
        message: isSelf
          ? "You will no longer see this circle's members on the map."
          : "This member will be removed from the circle.",
        confirmLabel: isSelf ? "Leave" : "Remove",
        cancelLabel: "Cancel",
        onConfirm: doRemove,
        onCancel: () => setDialog(null),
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
            void reload();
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
      {/* Circle details */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Circle details</Text>
      </View>

      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <View style={styles.cardInner}>
          <View style={styles.fieldRow}>
            <Text style={styles.label}>Circle Name</Text>
            {isAdmin ? (
              <View style={styles.nameRow}>
                {editingName ? (
                  <>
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
                        disabled={saving || !nameDraft.trim()}
                        fullWidth={false}
                        height={40}
                        radius={GLASS_RADIUS_MD}
                      >
                        Save
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        onPress={() => {
                          setNameDraft(circle.name);
                          setEditingName(false);
                        }}
                        disabled={saving}
                        fullWidth={false}
                        height={40}
                        radius={GLASS_RADIUS_MD}
                      >
                        Cancel
                      </GlassButton>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.nameValueRow}>
                      <Text style={styles.nameValue}>{circle.name}</Text>
                      <GlassIconButton
                        icon="create-outline"
                        size={18}
                        tint={GLASS_PURPLE}
                        wash="none"
                        buttonSize={36}
                        accessibilityLabel="Edit circle name"
                        disabled={saving}
                        onPress={() => setEditingName(true)}
                      />
                    </View>
                  </>
                )}
              </View>
            ) : (
              <Text style={styles.nameValue}>{circle.name}</Text>
            )}
          </View>

          <View style={styles.divider} />

          <View style={styles.fieldRow}>
            <Text style={styles.label}>Invite Code</Text>
            <View style={styles.codeContainer}>
              <Text style={styles.code}>
                {activeInviteCode ?? circle.inviteCode}
              </Text>
              <GlassIconButton
                icon="copy-outline"
                size={18}
                tint={GLASS_PURPLE}
                wash="none"
                buttonSize={36}
                accessibilityLabel="Copy invite code"
                onPress={handleCopyInvite}
              />
            </View>
            <Text style={styles.hint}>
              {activeInviteCode
                ? `Share this code, link, or QR code below so family can join. Expires ${new Date(invite!.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.`
                : "No active invite right now. Tap Generate below to create a fresh link, code, and QR code."}
            </Text>
          </View>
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
              saving={saving}
              userId={userId}
              memberCount={members.length}
              onToggleRole={handleToggleRole}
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
                    onPress={() => {
                      void Clipboard.setStringAsync(invite.code);
                    }}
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
                      onPress={() => setConfirmRevoke(true)}
                      disabled={revoking}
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
          {confirmRevoke && (
            <View style={styles.revokeConfirm}>
              <Text style={styles.revokeConfirmText}>Revoke this invite? Its link, code, and QR code stop working.</Text>
              <GlassButton
                variant="danger"
                onPress={handleRevokeInvite}
                disabled={revoking}
                fullWidth={false}
                height={44}
                radius={GLASS_RADIUS_MD}
                accessibilityLabel="Confirm revoke invite"
              >
                Revoke it
              </GlassButton>
              <GlassButton
                variant="secondary"
                onPress={() => setConfirmRevoke(false)}
                disabled={revoking}
                fullWidth={false}
                height={44}
                radius={GLASS_RADIUS_MD}
                accessibilityLabel="Keep invite"
              >
                Keep it
              </GlassButton>
            </View>
          )}
        </View>
      </SolidSurface>
      {/* Join another circle */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>More circles</Text>
      </View>
      <SolidSurface style={styles.cardMember} washColor="#FFFFFF" shadowless>
        <GlassButton
          variant="secondary"
          onPress={() => router.push("/join-circle")}
          fullWidth={false}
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

      {/* Leave circle */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Leave circle</Text>
      </View>
      <SolidSurface style={styles.cardLeave} washColor="#FFFFFF" shadowless>
        <GlassButton
          variant="secondary"
          onPress={() => {
            if (!circle?.id || !userId) return;
            const doLeave = async () => {
              setDialog((d) => (d ? { ...d, loading: true, error: undefined } : d));
              try {
                await leaveCircle(circle!.id);
                await setCircleId(null);
                setActiveCircleId(null);
                setDialog(null);
                router.replace("/");
              } catch (e) {
                setDialog((d) =>
                  d
                    ? {
                        ...d,
                        loading: false,
                        error: e instanceof Error ? e.message : String(e),
                      }
                    : d
                );
              }
            };
            setDialog({
              type: "danger",
              icon: "log-out-outline",
              title: "Leave Circle?",
              message: "You won't see this circle's members on the map anymore.",
              confirmLabel: "Leave Circle",
              cancelLabel: "Cancel",
              onConfirm: doLeave,
              onCancel: () => setDialog(null),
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

      {/* Account: sharing pause + sign out */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Account</Text>
      </View>
      <SolidSurface style={styles.cardAccount} washColor="#FFFFFF" shadowless>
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
        </View>
      </SolidSurface>

      {/* Shared dialog for info, confirm, and error messages */}
      {dialog && (() => {
        const isDanger = dialog.type === "danger";
        return (
          <GlassDialog
            visible
            icon={dialog.icon}
            tone={isDanger ? "danger" : "default"}
            title={dialog.title}
            message={dialog.message}
            // eslint-disable-next-line react/no-children-prop
            children={dialog.children}
            confirmLabel={dialog.confirmLabel}
            cancelLabel={dialog.cancelLabel}
            loading={dialog.loading ?? false}
            error={dialog.error}
            onConfirm={dialog.onConfirm}
            onCancel={dialog.onCancel}
          />
        );
      })()}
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
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  fieldRow: {
    flexDirection: "column",
    gap: 6,
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginBottom: 6,
  },
  nameRow: {
    flexDirection: "column",
    gap: 6,
    width: "100%",
  },
  nameValueRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  nameValue: {
    flex: 1,
    color: GLASS_INK,
    fontSize: 16,
  },
  nameActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginVertical: 10,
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
  revokeConfirm: {
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    paddingTop: 4,
  },
  revokeConfirmText: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 18,
  },
  codeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255, 255, 255, 0.60)",
    padding: 12,
    borderRadius: GLASS_RADIUS_MD,
  },
  code: {
    fontSize: 20,
    fontWeight: "700",
    color: GLASS_INK,
    letterSpacing: 2,
  },
  hint: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    marginTop: 6,
    lineHeight: 18,
  },
  cardMember: {
    marginHorizontal: 16,
    marginBottom: 8,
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
