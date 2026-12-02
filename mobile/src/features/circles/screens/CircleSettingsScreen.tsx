import { useRouter } from "expo-router";
import { useState, useEffect } from "react";
import { StyleSheet, Text, View, TouchableOpacity } from "react-native";
import { StatusBar } from "expo-status-bar";

import { getCircle } from "../services/circles";
import { getCircleId } from "@/lib/db";

export default function CircleSettingsScreen() {
  const router = useRouter();
  const [inviteCode, setInviteCode] = useState("");
  const [circleName, setCircleName] = useState("");
  const [memberCount, setMemberCount] = useState(0);

  useEffect(() => {
    async function loadCircle() {
      const savedCircleId = await getCircleId();
      if (savedCircleId) {
        try {
          const circle = await getCircle(savedCircleId);
          if (circle) {
            setInviteCode(circle.inviteCode);
            setCircleName(circle.name);
            setMemberCount(circle.members?.length || 0);
          }
        } catch (e) {
          console.error("Failed to load circle:", e);
        }
      }
    }
    loadCircle();
  }, []);

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <View style={styles.header}>
        <Text style={styles.title}>Circle Settings</Text>
        <TouchableOpacity style={styles.closeButton} onPress={() => router.back()}>
          <Text style={styles.closeText}>Close</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Circle Name</Text>
        <Text style={styles.circleName}>{circleName || "My Circle"}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Invite Code</Text>
        <View style={styles.codeContainer}>
          <Text style={styles.code}>{inviteCode}</Text>
          <TouchableOpacity style={styles.copyButton} onPress={() => {}}>
            <Text style={styles.copyText}>Copy</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.hint}>Share this 6-character code with family members to join your Circle.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Members</Text>
        <View style={styles.memberInfo}>
          <Text style={styles.memberLabel}>You (Owner)</Text>
          <Text style={styles.memberStatus}>Online</Text>
        </View>
        <Text style={styles.memberCount}>{memberCount} total members</Text>
      </View>

      <TouchableOpacity style={styles.logoutButton} onPress={() => router.replace("/index")}>
        <Text style={styles.logoutText}>Sign Out</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    backgroundColor: "#fff",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: "600",
    color: "#333",
  },
  closeButton: {
    padding: 8,
  },
  closeText: {
    fontSize: 14,
    color: "#007AFF",
  },
  card: {
    backgroundColor: "#f8f9fa",
    padding: 20,
    borderRadius: 12,
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: "500",
    color: "#666",
    marginBottom: 12,
  },
  circleName: {
    fontSize: 18,
    color: "#333",
    fontWeight: "500",
  },
  codeContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#fff",
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  code: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#007AFF",
    letterSpacing: 2,
    fontFamily: "monospace",
  },
  copyButton: {
    padding: 8,
  },
  copyText: {
    fontSize: 14,
    color: "#007AFF",
    fontWeight: "500",
  },
  hint: {
    fontSize: 14,
    color: "#666",
    marginTop: 12,
    lineHeight: 20,
  },
  memberInfo: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e5e7eb",
  },
  memberLabel: {
    fontSize: 16,
    color: "#333",
  },
  memberStatus: {
    fontSize: 14,
    color: "#22c55e",
    fontWeight: "500",
  },
  memberCount: {
    fontSize: 14,
    color: "#666",
    marginTop: 8,
  },
  logoutButton: {
    marginTop: 24,
    padding: 16,
    backgroundColor: "#fee2e2",
    borderRadius: 8,
    alignItems: "center",
  },
  logoutText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#dc2626",
  },
});
