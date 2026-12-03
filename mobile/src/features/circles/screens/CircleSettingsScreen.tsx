import { useRouter } from "expo-router";
import { useState, useEffect, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Platform,
  StatusBar,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";

import {
  GlassDialog,
  GlassPill,
  GlassSheet,
  SolidSurface,
  GlassTextField,
  GlassButton,
  GlassIconButton,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
} from "@/shared/theme/glass";
import {
  getCircle,
  renameCircle,
  setMemberRole,
  removeMember,
  leaveCircle,
} from "@/features/circles/services/circles";
import { getDeviceId, getCircleId } from "@/lib/db";

type Member = {
  deviceId: string;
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
  deviceId: string | null;
  memberCount: number;
  onToggleRole: (m: Member) => void;
  onRemove: (m: Member) => void;
};

function MemberRow({
  item,
  isAdmin,
  saving,
  deviceId,
  memberCount,
  onToggleRole,
  onRemove,
}: MemberRowProps) {
  return (
    <View style={styles.memberRow}>
      <View style={styles.avatar}>
        <Text style={styles.initial}>
          {(item.displayName ?? item.deviceId ?? "?").charAt(0).toUpperCase()}
        </Text>
      </View>
      <View style={styles.memberInfo}>
        <Text style={styles.memberName}>
          {item.displayName ?? item.deviceId ?? "Unknown"}
        </Text>
        {item.role === "admin" ? (
          <Text style={styles.roleAdmin}>Admin</Text>
        ) : (
          <Text style={styles.roleMember}>Member</Text>
        )}
      </View>
      <View style={styles.memberActions}>
        {isAdmin && item.role === "admin" && memberCount > 1 && (
          <GlassButton
            variant="secondary"
            onPress={() => onToggleRole(item)}
            disabled={saving}
            fullWidth
            height={32}
            radius={6}
          >
            Member
          </GlassButton>
        )}
        {isAdmin && item.role === "member" && (
          <GlassButton
            variant="secondary"
            onPress={() => onToggleRole(item)}
            disabled={saving}
            fullWidth
            height={32}
            radius={6}
          >
            Admin
          </GlassButton>
        )}
        {(isAdmin || item.deviceId === deviceId) && (
          <GlassIconButton
            icon="trash-outline"
            size={18}
            tint={GLASS_RED}
            wash="none"
            buttonSize={36}
            accessibilityLabel={`Remove ${item.displayName ?? item.deviceId}`}
            disabled={saving}
            onPress={() => onRemove(item)}
          />
        )}
      </View>
    </View>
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
  const [circle, setCircle] = useState<CircleData | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [memberModalVisible, setMemberModalVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);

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

  useEffect(() => {
    async function load() {
      const savedCircleId = await getCircleId();
      const savedDeviceId = await getDeviceId();
      if (savedDeviceId) setDeviceId(savedDeviceId);
      if (!savedCircleId) return;
      try {
        const data = await getCircle(savedCircleId, savedDeviceId || undefined);
        if (!data) return;
        setCircle(data);
        setMyRole((data.callerRole === "admin" ? "admin" : "member") as "admin" | "member");
        setNameDraft(data.name);
      } catch (e) {
        console.error("Failed to load circle settings:", e);
      }
    }
    load();
  }, []);

  const members = circle?.members ?? [];

  const handleClose = () => router.back();

  const handleCopyInvite = async () => {
    if (!circle?.inviteCode) return;
    try {
      await Clipboard.setStringAsync(circle.inviteCode);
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
          <Text style={styles.dialogCode}>{circle.inviteCode}</Text>
        </View>
      ),
      confirmLabel: "OK",
      onConfirm: () => setDialog(null),
      onCancel: () => setDialog(null),
    });
  };

  const handleRename = async () => {
    if (!circle?.id || !deviceId || !nameDraft.trim()) return;
    setSaving(true);
    try {
      await renameCircle(circle.id, nameDraft.trim(), deviceId);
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
    if (!circle?.id || !deviceId || !isAdmin) return;
    const nextRole: "admin" | "member" = member.role === "admin" ? "member" : "admin";
    setSaving(true);
    try {
      await setMemberRole(circle.id, member.deviceId, deviceId, nextRole);
      setCircle((c) =>
        c
          ? {
              ...c,
              members: c.members.map((m) =>
                m.deviceId === member.deviceId ? { ...m, role: nextRole } : m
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
      if (!circle?.id || !deviceId) return;
      const isSelf = member.deviceId === deviceId;
      const isAdminReq = isAdmin || isSelf;
      if (!isAdminReq) return;

      const doRemove = async () => {
        setDialog((d) => (d ? { ...d, loading: true, error: undefined } : d));
        try {
          if (isSelf) {
            await leaveCircle(circle!.id, deviceId!);
            setDialog(null);
            router.back();
          } else {
            await removeMember(circle!.id, member.deviceId, deviceId);
            setCircle((c) =>
              c
                ? {
                    ...c,
                    members: c.members.filter((m) => m.deviceId !== member.deviceId),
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
        title: isSelf ? "Leave Circle?" : `Remove ${member.displayName ?? member.deviceId}?`,
        message: isSelf
          ? "You will no longer see this circle's members on the map."
          : "This member will be removed from the circle.",
        confirmLabel: isSelf ? "Leave" : "Remove",
        cancelLabel: "Cancel",
        onConfirm: doRemove,
        onCancel: () => setDialog(null),
      });
    },
    [circle?.id, deviceId, isAdmin]
  );

  if (!circle) return null;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.header}>
        <GlassIconButton
          icon="close-outline"
          size={22}
          tint={GLASS_INK}
          wash="none"
          buttonSize={40}
          accessibilityLabel="Close"
          onPress={handleClose}
        />
        <Text style={styles.title}>Circle Settings</Text>
        <View style={styles.closeSpacer} />
      </View>

      {/* Circle details */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Circle details</Text>
      </View>

      <SolidSurface style={styles.card} washColor="#FFFFFF">
        <View style={styles.cardInner}>
          <View style={styles.row}>
            <Text style={styles.label}>Circle Name</Text>
            {isAdmin ? (
              <View style={styles.nameRow}>
                {editingName ? (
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
                ) : (
                  <Text style={styles.nameValue}>{circle.name}</Text>
                )}
                {editingName ? (
                  <>
                    <GlassButton
                      variant="primary"
                      onPress={handleRename}
                      disabled={saving || !nameDraft.trim()}
                      fullWidth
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
                      fullWidth
                      height={40}
                      radius={GLASS_RADIUS_MD}
                    >
                      Cancel
                    </GlassButton>
                  </>
                ) : (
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
                )}
              </View>
            ) : (
              <Text style={styles.nameValue}>{circle.name}</Text>
            )}
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.label}>Invite Code</Text>
            <View style={styles.codeContainer}>
              <Text style={styles.code}>{circle.inviteCode}</Text>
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
              Share this code so family can join your Circle.
            </Text>
          </View>
        </View>
      </SolidSurface>

      {/* Members */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Members ({members.length})</Text>
        {isAdmin && (
          <GlassButton
            variant="secondary"
            onPress={() => setMemberModalVisible(true)}
            fullWidth
            height={40}
            radius={GLASS_RADIUS_MD}
          >
            <View style={styles.addRow}>
              <Ionicons name="person-add-outline" size={18} color={GLASS_PURPLE} />
              <Text style={styles.addText}>Add people to Circle</Text>
            </View>
          </GlassButton>
        )}
      </View>

      <FlatList
        data={members}
        keyExtractor={(item) => item.deviceId}
        renderItem={({ item }) => (
          <MemberRow
            item={item}
            isAdmin={isAdmin}
            saving={saving}
            deviceId={deviceId}
            memberCount={members.length}
            onToggleRole={handleToggleRole}
            onRemove={handleRemoveMember}
          />
        )}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={<EmptyMembers />}
      />

      {/* Leave circle */}
      <View style={styles.sectionLabel}>
        <GlassButton
          variant="secondary"
          onPress={() => {
            if (!circle?.id || !deviceId) return;
            const doLeave = async () => {
              setDialog((d) => (d ? { ...d, loading: true, error: undefined } : d));
              try {
                await leaveCircle(circle!.id, deviceId!);
                setDialog(null);
                router.back();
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
      </View>

      {/* Add member modal */}
      <GlassSheet visible={memberModalVisible} onClose={() => setMemberModalVisible(false)}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Add people to Circle</Text>
          <Text style={styles.modalHint}>
            Ask them to download Life360 and enter this invite code:
          </Text>
          <View style={styles.modalCodeContainer}>
            <Text style={styles.modalCode}>{circle.inviteCode}</Text>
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
          <GlassPill style={styles.modalClose} onPress={() => setMemberModalVisible(false)}>
            <Text style={styles.modalCloseText}>Got it</Text>
          </GlassPill>
        </View>
      </GlassSheet>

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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: Platform.OS === "android" ? 10 : 4,
    paddingBottom: 12,
    backgroundColor: "#fff",
  },
  closeSpacer: {
    width: 44,
  },
  sectionLabel: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    marginTop: 16,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#333",
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: "600",
    color: "#111",
    textAlign: "center",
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
  label: {
    fontSize: 14,
    fontWeight: "500",
    color: "#666",
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  nameValue: {
    flex: 1,
    color: "#111",
    fontSize: 16,
  },
  divider: {
    height: 1,
    backgroundColor: "#e5e7eb",
    marginVertical: 10,
  },
  codeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fff",
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  code: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111",
    letterSpacing: 1,
    fontFamily: "monospace",
  },
  hint: {
    fontSize: 13,
    color: "#666",
    marginTop: 6,
    lineHeight: 18,
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(124, 58, 237, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  initial: {
    fontSize: 14,
    fontWeight: "bold",
    color: GLASS_PURPLE,
  },
  memberInfo: {
    flex: 1,
    marginHorizontal: 12,
  },
  memberName: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111",
  },
  roleAdmin: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
    marginTop: 2,
  },
  roleMember: {
    fontSize: 12,
    fontWeight: "500",
    color: "#666",
    marginTop: 2,
  },
  memberActions: {
    alignItems: "flex-end",
    gap: 8,
  },
  separator: {
    height: 1,
    backgroundColor: "#f2f2f2",
    marginHorizontal: 16,
  },
  emptyMembers: {
    paddingVertical: 24,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 14,
    color: "#666",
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
    color: "#dc2626",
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
    color: "#666",
    textAlign: "center",
    marginBottom: 16,
    lineHeight: 20,
  },
  modalCodeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#f8f9fa",
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    marginBottom: 20,
  },
  modalCode: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111",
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
