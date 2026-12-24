import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Collapsible,
  ContentSwap,
  GlassButton,
  GlassTextField,
  KeyboardSafeView,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  useKeyboardFocusScroll,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  CONTACT_NAME_MAX_LENGTH,
  CONTACT_PHONE_MAX_LENGTH,
  CONTACT_RELATIONSHIP_MAX_LENGTH,
  getEmergencyContacts,
  upsertEmergencyContact,
  validateContactName,
  validateContactPhone,
  validateContactRelationship,
} from "../services/emergencyContacts";

type FieldErrors = {
  name?: string;
  phone?: string;
  relationship?: string;
  form?: string;
};

function ContactFormSkeleton({ bottomInset }: { bottomInset: number }) {
  return (
    <>
      <ScrollView
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        <SkeletonGroup>
          <View style={styles.skeletonHelper}>
            <Skeleton width="94%" height={12} radius={5} />
            <Skeleton
              width="78%"
              height={12}
              radius={5}
              style={styles.skeletonGap}
            />
          </View>
          <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
            <View style={styles.formInner}>
              <View style={styles.skeletonField}>
                <Skeleton width={62} height={13} radius={5} />
                <Skeleton width="100%" height={52} radius={16} />
              </View>
              <View style={styles.skeletonField}>
                <Skeleton width={104} height={13} radius={5} />
                <Skeleton width="100%" height={52} radius={16} />
              </View>
              <View style={styles.skeletonField}>
                <Skeleton width={98} height={13} radius={5} />
                <Skeleton width="100%" height={52} radius={16} />
                <Skeleton width={196} height={11} radius={5} />
              </View>
            </View>
          </SolidSurface>
        </SkeletonGroup>
      </ScrollView>
      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(bottomInset, 16) },
        ]}
      >
        <Skeleton width="100%" height={50} radius={999} />
        <View style={styles.skeletonCancel}>
          <Skeleton width={64} height={13} radius={5} />
        </View>
      </View>
    </>
  );
}

export default function EmergencyContactFormScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scheduleScroll = useKeyboardFocusScroll(scrollRef);

  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const editingId = rawId?.trim() || null;
  const isEditing = Boolean(editingId);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [relationship, setRelationship] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [loading, setLoading] = useState(isEditing);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!editingId) return;
    let cancelled = false;
    (async () => {
      try {
        const contacts = await getEmergencyContacts();
        const found = contacts.find((c) => c.id === editingId);
        if (cancelled) return;
        if (!found) {
          throw new Error("This emergency contact may have been removed.");
        }
        setName(found.name);
        setPhone(found.phone);
        setRelationship(found.relationship ?? "");
        setLoadError(null);
      } catch (e) {
        if (!cancelled) {
          setLoadError(
            e instanceof Error ? e.message : "Failed to load emergency contact."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingId, reloadTick]);

  const clearFieldError = (field: keyof FieldErrors) => {
    setErrors((prev) => {
      if (!prev[field] && !prev.form) return prev;
      const next = { ...prev };
      delete next[field];
      delete next.form;
      return next;
    });
  };

  const handleSave = async () => {
    if (saving) return;

    const nextErrors: FieldErrors = {};
    let cleanName = "";
    let cleanPhone = "";
    let cleanRelationship: string | null = null;

    try {
      cleanName = validateContactName(name);
    } catch (e) {
      nextErrors.name = e instanceof Error ? e.message : "Enter a valid name.";
    }
    try {
      cleanPhone = validateContactPhone(phone);
    } catch (e) {
      nextErrors.phone =
        e instanceof Error ? e.message : "Enter a valid phone number.";
    }
    try {
      cleanRelationship = validateContactRelationship(relationship);
    } catch (e) {
      nextErrors.relationship =
        e instanceof Error ? e.message : "Enter a valid relationship.";
    }

    if (nextErrors.name || nextErrors.phone || nextErrors.relationship) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await upsertEmergencyContact({
        id: editingId,
        name: cleanName,
        phone: cleanPhone,
        relationship: cleanRelationship,
      });
      router.back();
    } catch (e) {
      setErrors({
        form: e instanceof Error ? e.message : "Failed to save contact.",
      });
    } finally {
      setSaving(false);
    }
  };

  const headerTitle = isEditing ? "Edit Contact" : "Add Contact";
  const stateKey = loading ? "loading" : loadError ? "error" : "ready";

  return (
    <KeyboardSafeView style={styles.container}>
      <Stack.Screen options={{ headerTitle }} />
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <ContactFormSkeleton bottomInset={insets.bottom} />
        ) : stateKey === "error" && loadError ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load contact"
              message={loadError}
              onRetry={() => {
                setLoading(true);
                setLoadError(null);
                setReloadTick((t) => t + 1);
              }}
            />
          </View>
        ) : (
          <>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={styles.helperText}>
          Save someone you trust so you can reach them fast in an emergency.
          Only you can see this list.
        </Text>

        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.formInner}>
            <GlassTextField
              label="Name"
              icon="person-outline"
              placeholder="Full name"
              value={name}
              onChangeText={(text) => {
                setName(text);
                clearFieldError("name");
              }}
              error={errors.name}
              maxLength={CONTACT_NAME_MAX_LENGTH}
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="next"
              onFocus={() => scheduleScroll(90)}
            />

            <GlassTextField
              label="Phone number"
              icon="call-outline"
              placeholder="+91 98765 43210"
              value={phone}
              onChangeText={(text) => {
                setPhone(text);
                clearFieldError("phone");
              }}
              error={errors.phone}
              keyboardType="phone-pad"
              maxLength={CONTACT_PHONE_MAX_LENGTH}
              returnKeyType="next"
              onFocus={() => scheduleScroll(150)}
            />

            <GlassTextField
              label="Relationship"
              icon="heart-outline"
              placeholder="e.g. Mom, Brother, Doctor"
              value={relationship}
              onChangeText={(text) => {
                setRelationship(text);
                clearFieldError("relationship");
              }}
              error={errors.relationship}
              maxLength={CONTACT_RELATIONSHIP_MAX_LENGTH}
              autoCapitalize="words"
              returnKeyType="done"
              helper="Optional, helps you recognize this person quickly."
              onFocus={() => scheduleScroll("end")}
              onSubmitEditing={() => void handleSave()}
            />

            <Collapsible open={!!errors.form}>
              {errors.form ? (
                <View style={styles.formError}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={16}
                    color={GLASS_RED}
                  />
                  <Text style={styles.formErrorText}>{errors.form}</Text>
                </View>
              ) : null}
            </Collapsible>
          </View>
        </SolidSurface>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        <GlassButton
          icon="checkmark"
          onPress={() => void handleSave()}
          loading={saving}
          disabled={saving}
          accessibilityLabel={
            isEditing ? "Save emergency contact" : "Add emergency contact"
          }
        >
          {isEditing ? "Save changes" : "Add contact"}
        </GlassButton>
        <TouchableOpacity
          style={styles.cancelButton}
          activeOpacity={0.7}
          disabled={saving}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        >
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
          </>
        )}
      </ContentSwap>
    </KeyboardSafeView>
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
    paddingBottom: 24,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  card: {
    marginHorizontal: 16,
    overflow: "hidden",
  },
  formInner: {
    padding: 16,
    gap: 16,
  },
  formError: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#FEF2F2",
  },
  formErrorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: SCREEN_BACKGROUND,
  },
  cancelButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 13,
    marginTop: 4,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  skeletonHelper: {
    marginHorizontal: 16,
    marginBottom: 14,
  },
  skeletonGap: {
    marginTop: 5,
  },
  skeletonField: {
    gap: 8,
  },
  skeletonCancel: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 17,
    marginTop: 4,
  },
});
