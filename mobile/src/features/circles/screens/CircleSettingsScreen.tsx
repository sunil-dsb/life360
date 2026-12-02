import { useRouter } from "expo-router";
import { useState, useEffect, useCallback } from "react";
import { StyleSheet, Text, View, TextInput, TouchableOpacity, FlatList, Alert, Platform } from "react-native";
import { StatusBar } from "expo-status-bar";
import Ionicons from "@expo/vector-icons/Ionicons";

import {
  GlassPill,
  GlassSheet,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_PURPLE,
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
          <TouchableOpacity
            style={styles.adminToggle}
            onPress={() => onToggleRole(item)}
            disabled={saving}
          >
            <Text style={styles.adminToggleText}>Member</Text>
          </TouchableOpacity>
        )}
        {isAdmin && item.role === "member" && (
          <TouchableOpacity
            style={styles.adminToggle}
            onPress={() => onToggleRole(item)}
            disabled={saving}
          >
            <Text style={styles.adminToggleText}>Admin</Text>
          </TouchableOpacity>
        )}
        {(isAdmin || item.deviceId === deviceId) && (
          <TouchableOpacity
            style={styles.removeButton}
            onPress={() => onRemove(item)}
            disabled={saving}
          >
            <Ionicons name="trash-outline" size={18} color="#dc2626" />
          </TouchableOpacity>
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
  const [leaveModalVisible, setLeaveModalVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<"admin" | "member" | null>(null);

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
    Alert.alert("Invite Code", circle.inviteCode, [
      { text: "OK", style: "cancel" },
    ]);
  };

  const handleRename = async () => {
    if (!circle?.id || !deviceId || !nameDraft.trim()) return;
    setSaving(true);
    try {
      await renameCircle(circle.id, nameDraft.trim(), deviceId);
      setCircle((c) => (c ? { ...c, name: nameDraft.trim() } : c));
      setEditingName(false);
    } catch (e) {
      Alert.alert("Rename failed", e instanceof Error ? e.message : String(e));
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
      Alert.alert(
        "Role change failed",
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveMember = useCallback(
    async (member: Member) => {
      if (!circle?.id || !deviceId) return;
      const isSelf = member.deviceId === deviceId;
      const isAdminReq = isAdmin || isSelf;
      if (!isAdminReq) return;

      await Alert.alert(
        isSelf ? "Leave Circle?" : `Remove ${member.displayName ?? member.deviceId}?`,
        isSelf
          ? "You will no longer see this circle's members on the map."
          : "This member will be removed from the circle.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: isSelf ? "Leave" : "Remove",
            style: "destructive",
            onPress: async () => {
              setSaving(true);
              try {
                if (isSelf) {
                  await leaveCircle(circle!.id, deviceId!);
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
                }
              } catch (e) {
                Alert.alert(
                  "Remove failed",
                  e instanceof Error ? e.message : String(e)
                );
              } finally {
                setSaving(false);
              }
            },
          },
        ]
      );
    },
    [circle?.id, deviceId, isAdmin]
  );

  if (!circle) return null;

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <View style={styles.header}>
        <TouchableOpacity style={styles.closeButton} onPress={handleClose}>
          <Ionicons name="close-outline" size={22} color={GLASS_INK} />
        </TouchableOpacity>
        <Text style={styles.title}>Circle Settings</Text>
        <View style={styles.closeSpacer} />
      </View>

      {/* Circle details */}
      <View style={styles.sectionLabel}>Circle details</View>

      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.label}>Circle Name</Text>
          {isAdmin ? (
            <View style={styles.nameRow}>
              <TextInput
                style={styles.nameInput}
                value={nameDraft}
                onChangeText={setNameDraft}
                placeholder={circle.name}
                editable={editingName}
                onSubmitEditing={handleRename}
              />
              {editingName ? (
                <>
                  <TouchableOpacity
                    style={styles.saveButton}
                    onPress={handleRename}
                    disabled={saving || !nameDraft.trim()}
                  >
                    <Text style={styles.saveText}>Save</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.cancelButton}
                    onPress={() => {
                      setNameDraft(circle.name);
                      setEditingName(false);
                    }}
                  >
                    <Text style={styles.cancelText}>Cancel</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity
                  style={styles.editButton}
                  onPress={() => setEditingName(true)}
                  disabled={saving}
                >
                  <Ionicons
                    name="create-outline"
                    size={18}
                    color={GLASS_PURPLE}
                  />
                </TouchableOpacity>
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
            <TouchableOpacity style={styles.copyButton} onPress={handleCopyInvite}>
              <Ionicons name="copy-outline" size={18} color={GLASS_PURPLE} />
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>Share this code so family can join your Circle.</Text>
        </View>
      </View>

      {/* Members */}
      <View style={styles.sectionLabel}>
        <Text style={styles.sectionTitle}>Members ({members.length})</Text>
        {isAdmin && (
          <TouchableOpacity style={styles.addButton} onPress={() => setMemberModalVisible(true)}>
            <Ionicons name="person-add-outline" size={18} color={GLASS_PURPLE} />
            <Text style={styles.addText}>Add people to Circle</Text>
          </TouchableOpacity>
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
        <TouchableOpacity
          style={styles.leaveButton}
          onPress={() => setLeaveModalVisible(true)}
        >
          <Ionicons name="log-out-outline" size={18} color="#dc2626" />
          <Text style={styles.leaveText}>Leave Circle</Text>
        </TouchableOpacity>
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
            <TouchableOpacity style={styles.modalCopy} onPress={handleCopyInvite}>
              <Ionicons name="copy-outline" size={18} color={GLASS_PURPLE} />
            </TouchableOpacity>
          </View>
          <GlassPill style={styles.modalClose} onPress={() => setMemberModalVisible(false)}>
            <Text style={styles.modalCloseText}>Got it</Text>
          </GlassPill>
        </View>
      </GlassSheet>

      {/* Leave confirmation modal */}
      <GlassSheet visible={leaveModalVisible} onClose={() => setLeaveModalVisible(false)}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Leave Circle?</Text>
          <Text style={styles.modalHint}>
            You won&rsquo;t see this circle&rsquo;s members on the map anymore.
          </Text>
          <View style={styles.modalActions}>
            <TouchableOpacity style={styles.modalCancel} onPress={() => setLeaveModalVisible(false)}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalLeave}
              onPress={async () => {
                if (!circle?.id || !deviceId) return;
                setSaving(true);
                try {
                  await leaveCircle(circle.id, deviceId);
                  setLeaveModalVisible(false);
                  router.back();
                } catch (e) {
                  Alert.alert(
                    "Leave failed",
                    e instanceof Error ? e.message : String(e)
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              <Text style={styles.modalLeaveText}>Leave Circle</Text>
            </TouchableOpacity>
          </View>
        </View>
      </GlassSheet>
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
  closeButton: {
    padding: 8,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: "600",
    color: "#111",
    textAlign: "center",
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
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
  },
  addText: {
    fontSize: 14,
    fontWeight: "500",
    color: GLASS_PURPLE,
  },
  card: {
    backgroundColor: "#f8f9fa",
    borderRadius: 12,
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 12,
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
  nameInput: {
    flex: 1,
    color: "#111",
    fontSize: 16,
    borderBottomColor: "#e5e7eb",
    borderBottomWidth: 1,
    paddingVertical: 6,
  },
  nameValue: {
    flex: 1,
    color: "#111",
    fontSize: 16,
  },
  saveButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  saveText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  cancelButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "500",
    color: "#666",
  },
  editButton: {
    padding: 6,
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
  copyButton: {
    padding: 6,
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
  adminToggle: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: "rgba(124, 58, 237, 0.1)",
  },
  adminToggleText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  removeButton: {
    padding: 6,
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
  leaveButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  leaveText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#dc2626",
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
  modalCopy: {
    padding: 6,
  },
  modalClose: {
    marginTop: 8,
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
    width: "100%",
  },
  modalCancel: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  modalCancelText: {
    fontSize: 15,
    color: "#666",
  },
  modalLeave: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    backgroundColor: "#fee2e2",
    borderRadius: 8,
  },
  modalLeaveText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#dc2626",
  },
});
