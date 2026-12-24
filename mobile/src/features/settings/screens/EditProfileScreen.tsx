import Ionicons from "@expo/vector-icons/Ionicons";
import Feather from "@expo/vector-icons/Feather";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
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
  showDialog,
  useKeyboardFocusScroll,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  BUTTON_ACCENT_PURPLE,
  BUTTON_INK_ROSE,
  elevatedButtonStyle,
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RADIUS_MD,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { ProfileAvatar } from "../components/ProfileAvatar";
import {
  PROFILE_NAME_MAX_LENGTH,
  getMyProfile,
  updateMyProfile,
  uploadProfileAvatar,
  validateProfileName,
  validateProfilePhone,
} from "../services/profile";
import type { ProfileDto } from "../types";

function EditProfileSkeleton() {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      <SkeletonGroup>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.avatarCard}>
            <Skeleton width={88} height={88} radius={44} />
            <View style={styles.photoActions}>
              <Skeleton width={86} height={32} radius={16} />
              <Skeleton width={104} height={32} radius={16} />
            </View>
          </View>
        </SolidSurface>

        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.formInner}>
            <View style={styles.skeletonField}>
              <Skeleton width={96} height={13} radius={5} />
              <Skeleton width="100%" height={52} radius={16} />
            </View>
            <View style={styles.skeletonField}>
              <Skeleton width={104} height={13} radius={5} />
              <Skeleton width="100%" height={52} radius={16} />
              <Skeleton width={188} height={11} radius={5} />
            </View>
            <View style={styles.skeletonField}>
              <Skeleton width={110} height={13} radius={5} />
              <Skeleton width="100%" height={46} radius={14} />
            </View>
          </View>
        </SolidSurface>

        <View style={styles.saveWrap}>
          <Skeleton width="100%" height={50} radius={GLASS_RADIUS_MD} />
        </View>
      </SkeletonGroup>
    </ScrollView>
  );
}

export default function EditProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scheduleScroll = useKeyboardFocusScroll(scrollRef);

  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getMyProfile();
        if (cancelled) return;
        setProfile(data);
        setName(data.displayName);
        setPhone(data.phone ?? "");
        setLoadError(null);
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : "Failed to load profile.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const handlePickPhoto = async () => {
    if (uploadingPhoto || saving) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showDialog({
          icon: "images-outline",
          title: "Photo permission needed",
          message: "Allow photo access in Settings so you can upload a profile picture.",
          confirmLabel: "OK",
        });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;

      const asset = result.assets[0];
      setUploadingPhoto(true);
      const updated = await uploadProfileAvatar(asset.uri);
      setProfile(updated);
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Photo upload failed",
        message: e instanceof Error ? e.message : "Could not upload photo.",
        confirmLabel: "OK",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleUseGooglePhoto = async () => {
    if (!profile?.googlePhotoUrl || uploadingPhoto || saving) return;
    setUploadingPhoto(true);
    try {
      const updated = await updateMyProfile({ avatarUrl: profile.googlePhotoUrl });
      setProfile(updated);
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Could not update photo",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (uploadingPhoto || saving) return;
    setUploadingPhoto(true);
    try {
      const updated = await updateMyProfile({ avatarUrl: null });
      setProfile(updated);
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Could not remove photo",
        message: e instanceof Error ? e.message : String(e),
        confirmLabel: "OK",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async () => {
    if (!profile || saving || uploadingPhoto) return;
    setFormError(null);

    let cleanName: string;
    let cleanPhone: string | null;
    try {
      cleanName = validateProfileName(name);
      cleanPhone = validateProfilePhone(phone);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Check your inputs.");
      return;
    }

    setSaving(true);
    try {
      const updated = await updateMyProfile({
        displayName: cleanName,
        phone: cleanPhone,
      });
      setProfile(updated);
      router.back();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  };

  const stateKey = profile
    ? "ready"
    : loading
      ? "loading"
      : loadError
        ? "error"
        : "empty";
  const trimmedName = name.trim();
  const normalizedPhone = phone.trim() || null;
  const hasChanges = profile
    ? trimmedName !== profile.displayName ||
      normalizedPhone !== (profile.phone ?? null)
    : false;
  const canUseGooglePhoto =
    !!profile?.googlePhotoUrl && profile.avatarUrl !== profile.googlePhotoUrl;

  return (
    <KeyboardSafeView style={styles.container}>
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <EditProfileSkeleton />
        ) : stateKey === "error" && loadError ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load profile"
              message={loadError}
              onRetry={() => {
                setLoading(true);
                setLoadError(null);
                setReloadTick((t) => t + 1);
              }}
            />
          </View>
        ) : stateKey === "ready" && profile ? (
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {/* Avatar picker header */}
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.avatarCard}>
            <TouchableOpacity
              style={styles.avatarTap}
              activeOpacity={0.8}
              disabled={uploadingPhoto || saving}
              onPress={() => void handlePickPhoto()}
              accessibilityRole="button"
              accessibilityLabel="Change profile photo"
            >
              <ProfileAvatar
                uri={profile.avatarUrl}
                name={trimmedName || profile.displayName}
                size={88}
              />
              <View style={styles.cameraCorner}>
                {uploadingPhoto ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Feather name="camera" size={14} color="#FFFFFF" />
                )}
              </View>
            </TouchableOpacity>

            <View style={styles.photoActions}>
              <TouchableOpacity
                style={styles.photoChip}
                activeOpacity={0.75}
                disabled={uploadingPhoto || saving}
                onPress={() => void handlePickPhoto()}
              >
                <Ionicons name="images-outline" size={14} color={BUTTON_ACCENT_PURPLE} />
                <Text style={styles.photoChipText}>Gallery</Text>
              </TouchableOpacity>

              {canUseGooglePhoto && (
                <TouchableOpacity
                  style={styles.photoChip}
                  activeOpacity={0.75}
                  disabled={uploadingPhoto || saving}
                  onPress={() => void handleUseGooglePhoto()}
                >
                  <Ionicons name="logo-google" size={13} color={BUTTON_ACCENT_PURPLE} />
                  <Text style={styles.photoChipText}>Google photo</Text>
                </TouchableOpacity>
              )}

              {!!profile.avatarUrl && (
                <TouchableOpacity
                  style={[styles.photoChip, styles.photoChipDanger]}
                  activeOpacity={0.75}
                  disabled={uploadingPhoto || saving}
                  onPress={() => void handleRemovePhoto()}
                >
                  <Ionicons name="trash-outline" size={14} color={BUTTON_INK_ROSE} />
                  <Text style={styles.photoChipDangerText}>Remove</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </SolidSurface>

        {/* Form details */}
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.formInner}>
            <GlassTextField
              label="Display name"
              icon="person-outline"
              placeholder="Your name"
              value={name}
              onChangeText={(text) => {
                setName(text);
                if (formError) setFormError(null);
              }}
              maxLength={PROFILE_NAME_MAX_LENGTH}
              autoCapitalize="words"
              returnKeyType="next"
              onFocus={() => scheduleScroll(120)}
            />

            <GlassTextField
              label="Phone number"
              icon="call-outline"
              placeholder="+91 98765 43210"
              value={phone}
              onChangeText={(text) => {
                setPhone(text);
                if (formError) setFormError(null);
              }}
              keyboardType="phone-pad"
              maxLength={20}
              helper="Optional, visible to your circle members."
              onFocus={() => scheduleScroll("end")}
            />

            {/* Google Link status */}
            <View style={styles.googleSection}>
              <Text style={styles.fieldLabel}>Google account</Text>
              <View style={styles.googleRow}>
                <View style={styles.googleLeft}>
                  <Ionicons name="logo-google" size={18} color={GLASS_INK} />
                  <Text style={styles.googleEmail} numberOfLines={1}>
                    {profile.email ?? "Signed in with Google"}
                  </Text>
                </View>
                {profile.googleConnected && (
                  <View style={styles.connectedPill}>
                    <Ionicons name="checkmark-circle" size={13} color={GLASS_GREEN} />
                    <Text style={styles.connectedText}>Linked</Text>
                  </View>
                )}
              </View>
            </View>

            <Collapsible open={!!formError}>
              {formError ? <Text style={styles.formError}>{formError}</Text> : null}
            </Collapsible>
          </View>
        </SolidSurface>

        <View style={styles.saveWrap}>
          <GlassButton
            variant="primary"
            onPress={() => void handleSave()}
            loading={saving}
            disabled={!hasChanges || !trimmedName || saving || uploadingPhoto}
            height={50}
            radius={GLASS_RADIUS_MD}
          >
            Save changes
          </GlassButton>
        </View>
      </ScrollView>
        ) : null}
      </ContentSwap>
    </KeyboardSafeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: 16,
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
  card: {
    marginHorizontal: 16,
    marginBottom: 14,
    overflow: "hidden",
  },
  avatarCard: {
    padding: 20,
    alignItems: "center",
    gap: 14,
  },
  avatarTap: {
    position: "relative",
  },
  cameraCorner: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 2.5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  photoActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
  },
  photoChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    ...elevatedButtonStyle("secondary", "compact"),
  },
  photoChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
  photoChipDanger: {
    ...elevatedButtonStyle("rose", "compact"),
  },
  photoChipDangerText: {
    fontSize: 13,
    fontWeight: "600",
    color: BUTTON_INK_ROSE,
  },
  formInner: {
    padding: 16,
    gap: 16,
  },
  googleSection: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  googleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(26, 26, 30, 0.04)",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: GLASS_RADIUS_MD,
    gap: 10,
  },
  googleLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  googleEmail: {
    flex: 1,
    fontSize: 14,
    color: GLASS_INK,
    fontWeight: "500",
  },
  connectedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  connectedText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_GREEN,
  },
  formError: {
    fontSize: 13,
    color: GLASS_RED,
    fontWeight: "500",
  },
  saveWrap: {
    marginHorizontal: 16,
    marginTop: 4,
  },
  skeletonField: {
    gap: 8,
  },
});
