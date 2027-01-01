import Ionicons from "@expo/vector-icons/Ionicons";
import Feather from "@expo/vector-icons/Feather";
import { useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useState } from "react";
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Collapsible,
  ContentSwap,
  GlassButton,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  showDialog,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  BUTTON_ACCENT_PURPLE,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  MAX_EMERGENCY_CONTACTS,
  deleteEmergencyContact,
  getEmergencyContacts,
} from "../services/emergencyContacts";
import type { EmergencyContactDto } from "../types";

function ContactCardSkeleton() {
  return (
    <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
      <View style={styles.cardBody}>
        <Skeleton width={44} height={44} radius={22} />
        <View style={styles.info}>
          <Skeleton width={132} height={16} radius={5} />
          <Skeleton
            width={116}
            height={13}
            radius={5}
            style={styles.skeletonGapSmall}
          />
        </View>
      </View>
      <View style={styles.cardActions}>
        <Skeleton width="32%" height={38} radius={12} />
        <Skeleton width="32%" height={38} radius={12} />
        <Skeleton width="32%" height={38} radius={12} />
      </View>
    </SolidSurface>
  );
}

function EmergencyContactsSkeleton() {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      <SkeletonGroup>
        <View style={styles.skeletonIntro}>
          <Skeleton width="94%" height={12} radius={5} />
          <Skeleton
            width="82%"
            height={12}
            radius={5}
            style={styles.skeletonGapSmall}
          />
          <Skeleton
            width="58%"
            height={12}
            radius={5}
            style={styles.skeletonGapSmall}
          />
        </View>
        <ContactCardSkeleton />
        <ContactCardSkeleton />
        <ContactCardSkeleton />
      </SkeletonGroup>
    </ScrollView>
  );
}

export default function EmergencyContactsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [contacts, setContacts] = useState<EmergencyContactDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadContacts = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const data = await getEmergencyContacts();
      if (isCancelled?.()) return;
      setContacts(data);
      setError(null);
    } catch (e) {
      if (!isCancelled?.()) {
        setError(
          e instanceof Error ? e.message : "Failed to load emergency contacts."
        );
      }
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void loadContacts(() => cancelled);
      return () => {
        cancelled = true;
      };
    }, [loadContacts])
  );

  const handleCall = useCallback(async (contact: EmergencyContactDto) => {
    const dial = contact.phone.replace(/[^\d+]/g, "");
    if (!dial) return;
    try {
      await Linking.openURL(`tel:${dial}`);
    } catch {
      showDialog({
        icon: "call-outline",
        title: "Couldn't start call",
        message: `Call ${contact.phone} from your phone app.`,
        confirmLabel: "OK",
      });
    }
  }, []);

  const handleDelete = useCallback((contact: EmergencyContactDto) => {
    showDialog({
      tone: "danger",
      icon: "trash-outline",
      title: `Delete ${contact.name}?`,
      message: "This person will be removed from your emergency contacts.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      onConfirm: async () => {
        await deleteEmergencyContact(contact.id);
        setContacts((curr) => curr.filter((c) => c.id !== contact.id));
      },
    });
  }, []);

  const stateKey =
    contacts.length > 0
      ? "ready"
      : loading
        ? "loading"
        : error
          ? "error"
          : "empty";
  const atLimit = contacts.length >= MAX_EMERGENCY_CONTACTS;

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <EmergencyContactsSkeleton />
        ) : stateKey === "error" && error ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load emergency contacts"
              message={error}
              onRetry={() => {
                setLoading(true);
                setError(null);
                void loadContacts();
              }}
            />
          </View>
        ) : (
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.introRow}>
          <Text style={styles.helperText}>
            Private list only you can see. Tapping Call opens your phone dialer
            (no automatic SMS is sent).
          </Text>
          {contacts.length > 0 && (
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>
                {contacts.length}/{MAX_EMERGENCY_CONTACTS}
              </Text>
            </View>
          )}
        </View>

        <Collapsible open={!!(error && contacts.length > 0)}>
          {error && contacts.length > 0 ? (
            <View style={styles.inlineError}>
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={GLASS_RED}
              />
              <Text style={styles.inlineErrorText} numberOfLines={2}>
                {error}
              </Text>
              <TouchableOpacity
                onPress={() => void loadContacts()}
                accessibilityRole="button"
                accessibilityLabel="Retry loading emergency contacts"
              >
                <Text style={styles.inlineRetryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </Collapsible>

        {contacts.length === 0 ? (
          <SolidSurface style={styles.emptyCard} washColor="#FFFFFF" shadowless>
            <View style={styles.emptyIconWrap}>
              <Ionicons name="heart-outline" size={30} color={GLASS_PURPLE} />
            </View>
            <Text style={styles.emptyTitle}>No emergency contacts yet</Text>
            <Text style={styles.emptyText}>
              Add up to {MAX_EMERGENCY_CONTACTS} people you trust so you can
              reach them quickly when it matters.
            </Text>
          </SolidSurface>
        ) : (
          contacts.map((contact) => {
            const initial = contact.name.trim().charAt(0).toUpperCase() || "?";
            return (
              <SolidSurface
                key={contact.id}
                style={styles.card}
                washColor="#FFFFFF"
                shadowless
              >
                <View style={styles.cardBody}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initial}</Text>
                  </View>
                  <View style={styles.info}>
                    <View style={styles.nameRow}>
                      <Text style={styles.name} numberOfLines={1}>
                        {contact.name}
                      </Text>
                      {contact.relationship ? (
                        <View style={styles.relationshipPill}>
                          <Text style={styles.relationshipText} numberOfLines={1}>
                            {contact.relationship}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.phone} numberOfLines={1}>
                      {contact.phone}
                    </Text>
                  </View>
                </View>

                <View style={styles.cardActions}>
                  <TouchableOpacity
                    style={[styles.actionButton, styles.callButton]}
                    activeOpacity={0.75}
                    onPress={() => void handleCall(contact)}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${contact.name}`}
                  >
                    <Ionicons name="call" size={15} color={GLASS_PURPLE} />
                    <Text style={styles.callText}>Call</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.actionButton}
                    activeOpacity={0.75}
                    onPress={() =>
                      router.push(
                        `/emergency-contact?id=${encodeURIComponent(contact.id)}`
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${contact.name}`}
                  >
                    <Feather name="edit-2" size={14} color={BUTTON_ACCENT_PURPLE} />
                    <Text style={styles.editText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.actionButton, styles.deleteButton]}
                    activeOpacity={0.75}
                    onPress={() => handleDelete(contact)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${contact.name}`}
                  >
                    <Ionicons name="trash-outline" size={15} color={GLASS_RED} />
                    <Text style={styles.deleteText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </SolidSurface>
            );
          })
        )}
      </ScrollView>
        )}
      </ContentSwap>

      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        {atLimit && (
          <Text style={styles.limitText}>
            {`You've reached the limit of ${MAX_EMERGENCY_CONTACTS} contacts.`}
          </Text>
        )}
        <GlassButton
          icon="person-add-outline"
          onPress={() => router.push("/emergency-contact")}
          disabled={atLimit}
          accessibilityLabel="Add emergency contact"
          fullWidth
          height={50}
        >
          Add emergency contact
        </GlassButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
    paddingBottom: 16,
  },
  introRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  helperText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
  },
  countPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  countPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  inlineError: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK,
  },
  inlineRetryText: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  skeletonIntro: {
    marginHorizontal: 16,
    marginBottom: 14,
  },
  skeletonGapSmall: {
    marginTop: 6,
  },
  emptyCard: {
    marginHorizontal: 16,
    paddingHorizontal: 24,
    paddingVertical: 34,
    alignItems: "center",
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 6,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 10,
    overflow: "hidden",
  },
  cardBody: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  info: {
    flex: 1,
    gap: 3,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  name: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  relationshipPill: {
    flexShrink: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(109, 40, 217, 0.10)",
  },
  relationshipText: {
    fontSize: 11,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
  phone: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
  },
  cardActions: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 12,
    paddingTop: 0,
  },
  actionButton: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(36, 0, 71, 0.05)",
  },
  callButton: {
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  deleteButton: {
    backgroundColor: "rgba(239, 68, 68, 0.09)",
  },
  callText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  editText: {
    fontSize: 13,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
  deleteText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_RED,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: SCREEN_BACKGROUND,
  },
  limitText: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginBottom: 8,
  },
});
