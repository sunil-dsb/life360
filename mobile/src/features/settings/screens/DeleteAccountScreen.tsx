import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuthStore } from "@/features/auth/store/authStore";
import {
  GlassButton,
  SolidSurface,
  hideDialog,
  showDialog,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { deleteMyAccount } from "../services/deleteAccount";

const DELETED_ITEMS = [
  "Your profile, phone number, avatar, and Google sign-in link",
  "Your live location and stored location history",
  "Emergency contacts and notification preferences",
  "Signed-in devices, sessions, and push tokens",
  "Your membership in every circle",
];

export default function DeleteAccountScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const handleDelete = useCallback(() => {
    showDialog({
      tone: "danger",
      icon: "trash-outline",
      title: "Permanently delete account?",
      message:
        "This action cannot be undone. Your profile, location history, contacts, notification settings, and devices will be erased.",
      confirmLabel: "Delete account",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await deleteMyAccount();
        clearAuth();
        hideDialog();
        router.replace("/");
      },
    });
  }, [clearAuth, router]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        <SolidSurface style={styles.warningCard} washColor="#FFFFFF" shadowless>
          <View style={styles.warningIcon}>
            <Ionicons name="warning-outline" size={28} color={GLASS_RED} />
          </View>
          <Text style={styles.warningTitle}>
            This permanently deletes your account
          </Text>
          <Text style={styles.warningText}>
            Once deleted, your account and personal data cannot be recovered.
          </Text>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>What will be deleted</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          {DELETED_ITEMS.map((item, index) => (
            <View key={item}>
              {index > 0 && <View style={styles.divider} />}
              <View style={styles.itemRow}>
                <Ionicons
                  name="close-circle-outline"
                  size={17}
                  color={GLASS_RED}
                />
                <Text style={styles.itemText}>{item}</Text>
              </View>
            </View>
          ))}
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>What happens to your circles</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.circleInfoBody}>
            <View style={styles.circleInfoRow}>
              <Ionicons
                name="people-outline"
                size={17}
                color={GLASS_PURPLE}
              />
              <Text style={styles.circleInfoText}>
                Circles with other members stay active. If you were the last
                admin, the member who joined earliest becomes admin.
              </Text>
            </View>
            <View style={styles.circleInfoRow}>
              <Ionicons
                name="person-remove-outline"
                size={17}
                color={GLASS_PURPLE}
              />
              <Text style={styles.circleInfoText}>
                If you are the only member of a circle, that circle is deleted
                with your account.
              </Text>
            </View>
          </View>
        </SolidSurface>

        <TouchableOpacity
          style={styles.exportRow}
          activeOpacity={0.75}
          onPress={() => router.push("/data-export")}
          accessibilityRole="button"
          accessibilityLabel="Export a copy of your data first"
        >
          <Ionicons
            name="cloud-download-outline"
            size={18}
            color={GLASS_PURPLE}
          />
          <Text style={styles.exportText}>
            Want a copy? Export your data first
          </Text>
          <Ionicons
            name="chevron-forward"
            size={16}
            color={GLASS_INK_MUTED}
          />
        </TouchableOpacity>

        <View style={styles.actionWrap}>
          <GlassButton
            variant="danger"
            icon="trash-outline"
            onPress={handleDelete}
            accessibilityLabel="Delete my account"
            fullWidth
            height={50}
          >
            Delete my account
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
  },
  warningCard: {
    marginHorizontal: 16,
    marginBottom: 4,
    padding: 18,
    alignItems: "center",
  },
  warningIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  warningTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  warningText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 5,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    marginTop: 14,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 4,
    overflow: "hidden",
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 16,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  itemText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: GLASS_INK,
  },
  circleInfoBody: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  circleInfoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
  },
  circleInfoText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
  },
  exportRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.08)",
  },
  exportText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  actionWrap: {
    marginHorizontal: 16,
    marginTop: 18,
  },
});
