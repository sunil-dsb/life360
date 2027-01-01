import { useRouter } from "expo-router";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  StatusBar,
  ScrollView,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import Ionicons from "@expo/vector-icons/Ionicons";
import QRCode from "react-native-qrcode-svg";
import * as Clipboard from "expo-clipboard";

import {
  Collapsible,
  ContentSwap,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  GlassTextField,
  GlassButton,
  GlassIconButton,
  KeyboardSafeView,
  hideDialog,
  showDialog,
  useKeyboardFocusScroll,
} from "@/shared/components";
import {
  BUTTON_ACCENT_PURPLE,
  elevatedButtonStyle,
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
  leaveCircle,
  removeMember,
  renameCircle,
  updateCircleIcon,
} from "@/features/circles/services/circles";
import { cleanupAfterCircleExit } from "@/features/circles/services/circleCleanup";
import {
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import { CircleIconPicker } from "@/features/circles/components/CircleIconPicker";
import {
  buildInviteShareMessage,
  buildInviteUrl,
  getCircleInvite,
  getOrCreateCircleInvite,
  inviteStatus,
  revokeCircleInvite,
  type CircleInvite,
} from "@/features/circles/services/invites";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { getCircleId } from "@/lib/db";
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

function InviteActiveSkeleton({ qrSize }: { qrSize: number }) {
  return (
    <View style={styles.inviteActiveStack}>
      <View style={styles.inviteActiveRow}>
        <Skeleton width={qrSize} height={qrSize} radius={10} />
        <View style={styles.inviteDetails}>
          <Skeleton width="100%" height={36} radius={10} />
          <Skeleton width={126} height={13} radius={5} />
          <Skeleton width={92} height={12} radius={5} />
        </View>
      </View>
      <View style={styles.inviteActionRow}>
        <View style={styles.inviteActionSlot}>
          <Skeleton width="100%" height={42} radius={GLASS_RADIUS_MD} />
        </View>
        <View style={styles.inviteActionSlot}>
          <Skeleton width="100%" height={42} radius={GLASS_RADIUS_MD} />
        </View>
      </View>
    </View>
  );
}

function CircleSettingsSkeleton({ qrSize }: { qrSize: number }) {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      <SkeletonGroup>
        <View style={styles.sectionLabel}>
          <Skeleton width={62} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.cardInner}>
            <View style={styles.identityRow}>
              <Skeleton width={52} height={52} radius={16} />
              <View style={styles.identityTextWrap}>
                <Skeleton width={132} height={18} radius={5} />
                <Skeleton
                  width={98}
                  height={13}
                  radius={5}
                  style={styles.skeletonGapSmall}
                />
              </View>
              <Skeleton width={64} height={30} radius={15} />
            </View>
          </View>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={84} height={16} radius={5} />
        </View>
        {[0, 1].map((row) => (
          <SolidSurface
            key={row}
            style={styles.card}
            washColor="#FFFFFF"
            shadowless
          >
            <View style={styles.cardInner}>
              <View style={styles.identityRow}>
                <Skeleton width={46} height={46} radius={23} />
                <View style={styles.identityTextWrap}>
                  <Skeleton width={126} height={15} radius={5} />
                  <Skeleton
                    width={72}
                    height={12}
                    radius={5}
                    style={styles.skeletonGapSmall}
                  />
                </View>
                <Skeleton width={26} height={26} radius={13} />
              </View>
            </View>
          </SolidSurface>
        ))}

        <View style={styles.sectionLabel}>
          <Skeleton width={98} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.cardInvite} washColor="#FFFFFF" shadowless>
          <View style={styles.inviteCardInner}>
            <InviteActiveSkeleton qrSize={qrSize} />
          </View>
        </SolidSurface>
      </SkeletonGroup>
    </ScrollView>
  );
}

type CircleData = {
  id: string;
  name: string;
  icon: CircleIcon;
  members: Member[];
  callerRole?: string | null;
};

export default function CircleSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const inviteQrSize = windowWidth < 360 ? 96 : windowWidth < 400 ? 116 : 128;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scheduleScroll = useKeyboardFocusScroll(scrollRef);
  const [circle, setCircle] = useState<CircleData | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [editingIcon, setEditingIcon] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  const [copiedLink, setCopiedLink] = useState<"link" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [savingCircle, setSavingCircle] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = myRole === "admin";

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [savedCircleId, savedUserId] = await Promise.all([
        getCircleId(),
        getCurrentUserId(),
      ]);
      if (cancelled) return;
      if (savedUserId) setUserId(savedUserId);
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
        setMyRole(data.callerRole === "admin" ? "admin" : "member");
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
    if (!isAdmin || !invite) return;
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

  const leaveCircleMessage = useMemo(() => {
    if (!circle) return "You won't see this circle's members, places, or past alerts anymore.";
    if (circle.members.length <= 1) {
      return "Since you're the only member, leaving will delete this circle and all of its places.";
    }
    const otherAdmins = circle.members.filter(
      (m) => m.userId !== userId && m.role === "admin"
    );
    if (isAdmin && otherAdmins.length === 0) {
      return "You won't see this circle's members, places, or past alerts anymore. As the last admin, the longest-standing member will automatically become admin.";
    }
    return "You won't see this circle's members, places, or past alerts anymore.";
  }, [circle, isAdmin, userId]);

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
        await cleanupAfterCircleExit(targetId);
        hideDialog();
        router.replace("/map");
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
          ? leaveCircleMessage
          : "This member will be removed from the circle and lose access to its locations and alerts.",
        confirmLabel: isSelf ? "Leave" : "Remove",
        cancelLabel: "Cancel",
        onConfirm: async () => {
          if (isSelf) {
            await leaveCircle(circle!.id);
            await cleanupAfterCircleExit(circle!.id);
            hideDialog();
            router.replace("/map");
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
    [circle, leaveCircleMessage, router, userId, isAdmin]
  );

  const screenState = circle
    ? "ready"
    : loading
      ? "loading"
      : error
        ? "error"
        : "empty";
  const inviteState =
    loading
      ? "loading"
      : invite && inviteStatus(invite) === "active"
        ? "active"
        : "empty";

  return (
    <KeyboardSafeView style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <ContentSwap stateKey={screenState} fill>
        {screenState === "loading" ? (
          <CircleSettingsSkeleton qrSize={inviteQrSize} />
        ) : screenState === "error" && error ? (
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
        ) : screenState === "ready" && circle ? (
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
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
                <Feather name="edit-2" size={14} color={BUTTON_ACCENT_PURPLE} />
                <Text style={styles.editPillText}>Edit</Text>
              </TouchableOpacity>
            )}
          </View>

          <Collapsible open={isAdmin && editingIcon}>
            {isAdmin && editingIcon ? (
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
            ) : null}
          </Collapsible>

          <Collapsible open={isAdmin && editingName}>
            {isAdmin && editingName ? (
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
                  onFocus={() => scheduleScroll(0)}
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
                    style={styles.nameActionBtn}
                  >
                    Cancel
                  </GlassButton>
                </View>
              </View>
              </>
            ) : null}
          </Collapsible>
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
          <Collapsible open={!!inviteError}>
            {inviteError ? (
              <Text style={styles.inviteError}>{inviteError}</Text>
            ) : null}
          </Collapsible>
          <ContentSwap
            stateKey={inviteState}
            contentStyle={styles.inviteSwapContent}
          >
          {inviteState === "loading" ? (
            <InviteActiveSkeleton qrSize={inviteQrSize} />
          ) : inviteState === "active" && invite ? (
            <View style={styles.inviteActiveStack}>
              <View style={styles.inviteActiveRow}>
                <QRCode
                  value={buildInviteUrl(invite.token)}
                  size={inviteQrSize}
                  backgroundColor="#FFFFFF"
                  color="#240047"
                />
                <View style={styles.inviteDetails}>
                  <View style={styles.inviteCodeChip}>
                    <Text style={styles.inviteCodeLabel}>CODE</Text>
                    <Text
                      style={styles.inviteCode}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.65}
                    >
                      {invite.code}
                    </Text>
                    <GlassIconButton
                      icon="copy-outline"
                      size={16}
                      tint={GLASS_PURPLE}
                      wash="none"
                      buttonSize={28}
                      style={styles.inviteCodeCopy}
                      accessibilityLabel="Copy invite code"
                      onPress={handleCopyInvite}
                    />
                  </View>
                  <Text style={styles.inviteExpiry} numberOfLines={1}>
                    Expires {new Date(invite.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                  </Text>
                  {isAdmin && (
                    <TouchableOpacity
                      style={styles.inviteRevokeLink}
                      onPress={handleRevokeInvite}
                      activeOpacity={0.65}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Revoke invite"
                    >
                      <Ionicons name="trash-outline" size={13} color={GLASS_RED} />
                      <Text style={styles.inviteRevokeText}>Revoke invite</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
              <View style={styles.inviteActionRow}>
                <View style={styles.inviteActionSlot}>
                  <GlassButton
                    variant="primary"
                    icon="share-social-outline"
                    iconSize={17}
                    onPress={() => {
                      void Share.share({
                        title: `Join "${circle?.name}"`,
                        message: buildInviteShareMessage(circle?.name, invite),
                      });
                    }}
                    height={42}
                    radius={GLASS_RADIUS_MD}
                    accessibilityLabel="Share invite link"
                  >
                    Share
                  </GlassButton>
                </View>
                <View style={styles.inviteActionSlot}>
                  <GlassButton
                    variant="secondary"
                    icon={copiedLink === "link" ? "checkmark" : "link-outline"}
                    iconSize={17}
                    onPress={() => {
                      void Clipboard.setStringAsync(buildInviteUrl(invite.token));
                      setCopiedLink("link");
                      setTimeout(() => setCopiedLink(null), 2000);
                    }}
                    height={42}
                    radius={GLASS_RADIUS_MD}
                    accessibilityLabel={copiedLink === "link" ? "Invite link copied" : "Copy invite link"}
                  >
                    {copiedLink === "link" ? "Copied" : "Copy"}
                  </GlassButton>
                </View>
              </View>
            </View>
          ) : (
            <>
              <View style={styles.inviteEmpty}>
                <Ionicons name="link-outline" size={28} color={GLASS_INK_MUTED} />
                <Text style={styles.inviteEmptyText}>
                  {isAdmin
                    ? "No active invite. Tap Generate to create a link, code, and QR code."
                    : "No active invite. Ask a circle admin to create one."}
                </Text>
                {isAdmin && (
                  <GlassButton
                    variant="primary"
                    icon="add-outline"
                    onPress={() => {
                      setGenerating(true);
                      setInviteError(null);
                      getOrCreateCircleInvite(circle.id)
                        .then((latest) => {
                          setInvite(latest);
                          setInviteError(null);
                        })
                        .catch((e) => {
                          // Keep the page and scroll position; the failure
                          // belongs to this card, not the whole screen.
                          setInviteError(
                            e instanceof Error ? e.message : "Could not create invite."
                          );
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
                )}
              </View>
            </>
          )}
          </ContentSwap>
        </View>
      </SolidSurface>
      {/* Create or join another circle */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>More circles</Text>
      </View>
      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <TouchableOpacity
          style={styles.accountNavRow}
          activeOpacity={0.75}
          onPress={() => router.push("/create-circle")}
          accessibilityRole="button"
          accessibilityLabel="Create a new circle"
        >
          <View style={styles.accountNavIcon}>
            <Ionicons name="add-circle-outline" size={20} color={GLASS_PURPLE} />
          </View>
          <View style={styles.accountTextWrap}>
            <Text style={styles.accountTitle}>Create a new circle</Text>
            <Text style={styles.accountDesc}>Start another private group for family or friends.</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
        </TouchableOpacity>

        <View style={styles.navDivider} />

        <TouchableOpacity
          style={styles.accountNavRow}
          activeOpacity={0.75}
          onPress={() => router.push("/join-circle")}
          accessibilityRole="button"
          accessibilityLabel="Join another circle"
        >
          <View style={styles.accountNavIcon}>
            <Ionicons name="people-outline" size={18} color={GLASS_PURPLE} />
          </View>
          <View style={styles.accountTextWrap}>
            <Text style={styles.accountTitle}>Join another circle</Text>
            <Text style={styles.accountDesc}>Enter an invite code or scan a QR code.</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
        </TouchableOpacity>
      </SolidSurface>

      {/* Account shortcut -> Settings hub (profile, sharing pause, devices, sign out) */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Account &amp; privacy</Text>
      </View>
      <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
        <TouchableOpacity
          style={styles.accountNavRow}
          activeOpacity={0.75}
          onPress={() => router.push("/settings")}
          accessibilityRole="button"
          accessibilityLabel="Account and profile settings"
        >
          <View style={styles.accountNavIcon}>
            <Ionicons name="person-outline" size={18} color={GLASS_PURPLE} />
          </View>
          <View style={styles.accountTextWrap}>
            <Text style={styles.accountTitle}>Profile, sharing &amp; devices</Text>
            <Text style={styles.accountDesc}>
              Edit your profile, pause location sharing, or manage signed-in phones.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={GLASS_INK_MUTED} />
        </TouchableOpacity>
      </SolidSurface>

      {/* Danger zone: leave or delete */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Danger zone</Text>
      </View>
      <View style={isAdmin ? styles.cardDangerAction : styles.cardLeave}>
        <GlassButton
          variant="rose"
          icon="log-out-outline"
          onPress={() => {
            if (!circle?.id || !userId) return;
            showDialog({
              tone: "danger",
              icon: "log-out-outline",
              title: "Leave Circle?",
              message: leaveCircleMessage,
              confirmLabel: "Leave Circle",
              cancelLabel: "Cancel",
              onConfirm: async () => {
                await leaveCircle(circle.id);
                await cleanupAfterCircleExit(circle.id);
                hideDialog();
                router.replace("/map");
              },
            });
          }}
          fullWidth
          height={50}
        >
          Leave Circle
        </GlassButton>
      </View>

      {isAdmin && (
        <View style={styles.cardLeave}>
          <GlassButton
            variant="danger"
            icon="trash-outline"
            onPress={handleDeleteCircle}
            disabled={savingCircle}
            fullWidth
            height={50}
            accessibilityLabel="Delete circle"
          >
            Delete Circle
          </GlassButton>
        </View>
      )}
    </ScrollView>
        ) : null}
      </ContentSwap>
    </KeyboardSafeView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingTop: 12,
  },
  skeletonGapSmall: {
    marginTop: 4,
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
    ...elevatedButtonStyle("secondary", "compact"),
  },
  editPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
  inlineEditor: {
    gap: 8,
    paddingBottom: 8,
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
    paddingBottom: 6,
  },
  nameActionBtn: {
    flex: 1,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginVertical: 14,
  },
  navDivider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 14,
  },
  cardInvite: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  inviteCardInner: {
    paddingTop: 16,
    alignItems: "center",
    gap: 12,
  },
  inviteSwapContent: {
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 18,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
  },
  inviteActiveStack: {
    width: "100%",
    gap: 14,
  },
  inviteActiveRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  inviteDetails: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  inviteActionRow: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  inviteActionSlot: {
    flex: 1,
    minWidth: 0,
  },
  inviteCodeChip: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(124, 58, 237, 0.07)",
    paddingLeft: 10,
    paddingRight: 2,
    paddingVertical: 3,
    borderRadius: 10,
  },
  inviteCodeLabel: {
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.8,
    color: GLASS_INK_MUTED,
  },
  inviteCode: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
    letterSpacing: 1.8,
    fontFamily: "monospace",
  },
  inviteCodeCopy: {
    marginLeft: "auto",
  },
  inviteExpiry: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
    textAlign: "left",
  },
  inviteRevokeLink: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    paddingVertical: 2,
    marginTop: -2,
  },
  inviteRevokeText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_RED,
  },
  inviteEmpty: {
    alignItems: "center",
    gap: 10,
    paddingVertical: 24,
  },
  inviteError: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_RED,
    marginBottom: 10,
    paddingHorizontal: 16,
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
  },
  cardLeave: {
    marginHorizontal: 16,
    marginBottom: 24,
  },
  accountNavRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    gap: 12,
  },
  accountNavIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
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
