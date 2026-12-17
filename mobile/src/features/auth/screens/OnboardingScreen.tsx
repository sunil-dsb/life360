import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState } from "react";

import { setCircleId } from "@/lib/db";
import {
  createCircle,
  joinCircle,
  signInWithGoogle,
  updateDisplayName,
} from "../services/auth";
import { useAuthStore } from "../store/authStore";
import { useInviteStore } from "@/features/circles/store/inviteStore";
import { CircleIconPicker } from "@/features/circles/components/CircleIconPicker";
import {
  DEFAULT_CIRCLE_ICON,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import { updateCircleIcon } from "@/features/circles/services/circles";

import { GlassButton, GlassTextField } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
  glassSheet,
} from "@/shared/theme/glass";
import { BrandMark } from "../components/BrandMark";

const BRAND_PURPLE = "#240047"; // matches native splash / BootSplash background

type Step = "login" | "name" | "create-circle" | "join-circle";

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((s) => s.userId);
  const storedDisplayName = useAuthStore((s) => s.displayName);
  const setStoredDisplayName = useAuthStore((s) => s.setDisplayName);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);
  const pendingInviteToken = useInviteStore((s) => s.pendingToken);
  const inviteRedirectHandledRef = useRef(false);

  const [step, setStep] = useState<Step>(userId ? "name" : "login");
  const [displayName, setDisplayNameText] = useState("");
  const [circleName, setCircleName] = useState("");
  const [circleIcon, setCircleIcon] = useState<CircleIcon>(DEFAULT_CIRCLE_ICON);
  const [inviteCode, setInviteCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isJoinStep = step === "join-circle";

  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the focused field (and its CTA) above the keyboard. Android's
  // adjustResize + this delay after focus lets the field settle first.
  const handleFieldFocus = useCallback(() => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 300);
  }, []);

  useEffect(
    () => () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    },
    []
  );

  // After sign-in: skip the name step when Google/profile already gave us a
  // name; only show it as a fallback when no name exists anywhere.
  useEffect(() => {
    if (!userId || step !== "login") return;
    const t = setTimeout(() => {
      if (pendingInviteToken && storedDisplayName) {
        inviteRedirectHandledRef.current = true;
        router.replace(`/join/${pendingInviteToken}`);
      } else if (storedDisplayName) {
        setStep("create-circle");
      } else {
        setStep("name");
      }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, storedDisplayName, pendingInviteToken]);

  // Invite link opened before sign-in: once signed in with a name, resume the
  // join on the confirm screen instead of asking to create a circle.
  useEffect(() => {
    if (inviteRedirectHandledRef.current) return;
    if (pendingInviteToken && userId && storedDisplayName) {
      inviteRedirectHandledRef.current = true;
      router.replace(`/join/${pendingInviteToken}`);
    }
  }, [pendingInviteToken, userId, storedDisplayName, router]);

  async function handleGoogleSignIn() {
    setLoading(true);
    setError("");
    try {
      const data = await signInWithGoogle();
      // Null means the user cancelled the Google picker , stay on this step.
      // On success the effect above routes by whether a name already exists.
      void data;
    } catch (err: any) {
      setError(err?.message || "Could not sign in with Google. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveName() {
    if (!displayName.trim()) {
      setError("Please enter your display name.");
      return;
    }
    if (!userId) {
      setError("Please sign in first.");
      setStep("login");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await updateDisplayName(displayName.trim());
      setStoredDisplayName(displayName.trim());
      if (pendingInviteToken) {
        // They arrived via an invite link: resume the join now they're named.
        inviteRedirectHandledRef.current = true;
        router.replace(`/join/${pendingInviteToken}`);
      } else {
        setStep("create-circle");
      }
    } catch (err: any) {
      setError(err?.message || "Could not save your name. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateCircle() {
    if (!circleName.trim()) {
      setError("Please enter a circle name.");
      return;
    }
    if (!userId) {
      setError("Please sign in first.");
      setStep("login");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const circle = await createCircle(circleName.trim());
      if (!circle?.id) {
        setError("Failed to create circle.");
        return;
      }
      if (circleIcon !== DEFAULT_CIRCLE_ICON) {
        await updateCircleIcon(circle.id, circleIcon).catch(() => undefined);
      }
      await setCircleId(circle.id);
      setActiveCircleId(circle.id);
      router.replace("/map");
    } catch (err: any) {
      setError(err?.message || "Could not create circle. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleJoinCircle() {
    const code = inviteCode.trim().toUpperCase();
    if (!code) {
      setError("Please enter an invite code.");
      return;
    }
    if (!userId) {
      setError("Please sign in first.");
      setStep("login");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await joinCircle(code);
      const circle = result.circle;
      if (!circle?.id) {
        setError("Invalid invite code.");
        return;
      }
      await setCircleId(circle.id);
      setActiveCircleId(circle.id);
      router.replace("/map");
    } catch (err: any) {
      setError(err?.message || "Could not join circle. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const topPadding = Math.max(insets.top, 24);

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.contentInner}>
            <View style={[styles.brandArea, { paddingTop: topPadding + 24 }]}>
              <View style={styles.glowRingOuter} />
              <View style={styles.glowRingInner} />
              <BrandMark onDark />
              <View style={styles.decoPin1} pointerEvents="none">
                <Text style={styles.decoPinText}>M</Text>
              </View>
              <View style={styles.decoPin2} pointerEvents="none">
                <Text style={styles.decoPinText}>S</Text>
              </View>
              <View style={styles.decoPin3} pointerEvents="none">
                <Text style={styles.decoPinText}>A</Text>
              </View>
            </View>

            <View style={glassSheet()}>
              <View style={styles.sheetContent}>
                <View style={styles.progressBarRow}>
                  <View style={[styles.progressBar, styles.progressBarActive]} />
                  <View
                    style={[
                      styles.progressBar,
                      step === "create-circle" || step === "join-circle"
                        ? styles.progressBarActive
                        : styles.progressBarInactive,
                    ]}
                  />
                </View>
            {step === "login" ? (
              <>
                <Text style={styles.headline}>Welcome to SafeCordon</Text>
                <Text style={styles.subtitle}>
                  See your family on the map , live, private, only for your circle.
                </Text>
                <GlassButton
                  variant="secondary"
                  icon="logo-google"
                  loading={loading}
                  disabled={loading}
                  onPress={handleGoogleSignIn}
                  height={54}
                  radius={999}
                  accessibilityLabel="Continue with Google"
                >
                  Continue with Google
                </GlassButton>
                <Text style={styles.loginHelper}>
                  New here? Signing in creates your account automatically.
                </Text>
              </>
            ) : step === "name" ? (
              <>
                <Text style={styles.headline}>What should your circle call you?</Text>
                <Text style={styles.subtitle}>This is how your family sees you on the map.</Text>
                <GlassTextField
                  label="Display name"
                  icon="person-outline"
                  placeholder="Your name"
                  value={displayName}
                  onChangeText={setDisplayNameText}
                  onFocus={handleFieldFocus}
                  autoCapitalize="words"
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={handleSaveName}
                  maxLength={50}
                  helper="Shown to your circle members only."
                />
                <GlassButton
                  variant="primary"
                  loading={loading}
                  disabled={loading || !displayName.trim()}
                  onPress={handleSaveName}
                  height={56}
                  radius={999}
                >
                  {loading ? "Saving…" : "Continue"}
                </GlassButton>
              </>
            ) : (
              <>
                <Text style={styles.headline}>
                  {isJoinStep ? "Join your circle" : "Create your circle"}
                </Text>
                <Text style={styles.subtitle}>
                  {isJoinStep
                    ? "Enter the 8-character code from your circle admin."
                    : "Your private map for family , only people you invite see it."}
                </Text>

                <View style={styles.segmented}>
                  <TouchableOpacity
                    style={[
                      styles.segmentedOption,
                      step === "create-circle" && styles.segmentedOptionSelected,
                    ]}
                    onPress={() => {
                      setStep("create-circle");
                      setError("");
                    }}
                    disabled={loading}
                    accessibilityRole="button"
                    accessibilityLabel="Create a circle"
                    accessibilityState={{ selected: step === "create-circle" }}
                  >
                    <Text
                      style={[
                        styles.segmentedText,
                        step === "create-circle" && styles.segmentedTextSelected,
                      ]}
                    >
                      Create
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.segmentedOption,
                      step === "join-circle" && styles.segmentedOptionSelected,
                    ]}
                    onPress={() => {
                      setStep("join-circle");
                      setError("");
                    }}
                    disabled={loading}
                    accessibilityRole="button"
                    accessibilityLabel="Join a circle"
                    accessibilityState={{ selected: step === "join-circle" }}
                  >
                    <Text
                      style={[
                        styles.segmentedText,
                        step === "join-circle" && styles.segmentedTextSelected,
                      ]}
                    >
                      Join
                    </Text>
                  </TouchableOpacity>
                </View>

                {isJoinStep ? (
                  <>
                    <GlassTextField
                      label="Invite code"
                      icon="key-outline"
                      placeholder="8-char invite code"
                      value={inviteCode}
                      onChangeText={setInviteCode}
                      onFocus={handleFieldFocus}
                      autoCapitalize="characters"
                      maxLength={8}
                      returnKeyType="done"
                      onSubmitEditing={handleJoinCircle}
                      helper="Ask a circle admin for their invite code, or scan their QR code."
                    />
                    <GlassButton
                      variant="primary"
                      loading={loading}
                      disabled={loading || inviteCode.length !== 8}
                      onPress={handleJoinCircle}
                      height={56}
                      radius={999}
                    >
                      {loading ? "Joining…" : "Join circle"}
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      icon="scan-outline"
                      disabled={loading}
                      onPress={() => router.push("/scan-qr")}
                      height={52}
                      radius={999}
                      accessibilityLabel="Scan invite QR code"
                    >
                      Scan QR code instead
                    </GlassButton>
                  </>
                ) : (
                  <>
                    <GlassTextField
                      label="Circle name"
                      icon={circleIcon}
                      placeholder="Circle name"
                      value={circleName}
                      onChangeText={setCircleName}
                      onFocus={handleFieldFocus}
                      autoCapitalize="words"
                      returnKeyType="done"
                      onSubmitEditing={handleCreateCircle}
                      helper="This is the name your family sees on the map."
                    />
                    <View style={styles.iconSection}>
                      <Text style={styles.iconLabel}>Circle icon</Text>
                      <CircleIconPicker
                        value={circleIcon}
                        onSelect={setCircleIcon}
                        disabled={loading}
                      />
                    </View>
                    <GlassButton
                      variant="primary"
                      loading={loading}
                      disabled={loading || !circleName.trim()}
                      onPress={handleCreateCircle}
                      height={56}
                      radius={999}
                    >
                      {loading ? "Creating…" : "Create circle"}
                    </GlassButton>
                  </>
                )}
              </>
            )}

            {error && (
              <View style={styles.errorBanner}>
                <View style={styles.errorBannerIcon}>
                  <Ionicons name="alert-circle-outline" size={16} color={GLASS_RED} />
                </View>
                <Text style={styles.errorBannerText}>{error}</Text>
              </View>
            )}
                {step !== "login" && step !== "name" && (
                  <TouchableOpacity
                    style={styles.backRow}
                    onPress={() => {
                      setStep("name");
                      setError("");
                    }}
                  >
                    <Ionicons name="chevron-back-outline" size={20} color={GLASS_INK_MUTED} />
                    <Text style={styles.backText}>Change name</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: BRAND_PURPLE,
  },
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
  },
  contentInner: {
    flex: 1,
    width: "100%",
  },
  brandArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 32,
  },
  glowRingOuter: {
    width: 320,
    height: 320,
    borderRadius: 160,
    borderWidth: 2,
    borderColor: "rgba(124, 58, 237, 0.30)",
    marginBottom: -275,
  },
  glowRingInner: {
    width: 230,
    height: 230,
    borderRadius: 115,
    borderWidth: 2,
    borderColor: "rgba(124, 58, 237, 0.45)",
    backgroundColor: "rgba(124, 58, 237, 0.18)",
    marginBottom: -153,
  },
  progressBarRow: {
    flexDirection: "row",
    gap: 6,
    width: "100%",
  },
  progressBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  progressBarActive: {
    backgroundColor: GLASS_PURPLE,
  },
  progressBarInactive: {
    backgroundColor: "rgba(124, 58, 237, 0.20)",
  },
  decoPin1: {
    position: "absolute",
    top: "18%",
    left: "14%",
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    backgroundColor: GLASS_PURPLE,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  decoPin2: {
    position: "absolute",
    top: "12%",
    right: "12%",
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    backgroundColor: "#10B981",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  decoPin3: {
    position: "absolute",
    bottom: "20%",
    right: "10%",
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2.5,
    borderColor: "#FFFFFF",
    backgroundColor: "#F59E0B",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  decoPinText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  sheetContent: {
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 32,
    gap: 16,
  },
  headline: {
    fontSize: 26,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.4,
    lineHeight: 32,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    marginTop: -8,
  },
  segmented: {
    flexDirection: "row",
    width: "100%",
    padding: 4,
    borderRadius: 999,
    backgroundColor: "rgba(26, 26, 30, 0.06)",
  },
  segmentedOption: {
    flex: 1,
    height: 44,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentedOptionSelected: {
    backgroundColor: "#FFFFFF",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  segmentedText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  segmentedTextSelected: {
    color: GLASS_INK,
  },
  loginHelper: {
    alignSelf: "stretch",
    textAlign: "center",
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: GLASS_RADIUS_MD,
    padding: 12,
    marginTop: 12,
    width: "100%",
  },
  errorBannerIcon: {
    marginRight: 8,
  },
  errorBannerText: {
    fontSize: 13,
    color: GLASS_RED,
    fontWeight: "600",
    flex: 1,
    lineHeight: 18,
  },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 16,
  },
  backText: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    fontWeight: "500",
  },
  iconSection: {
    width: "100%",
    gap: 8,
  },
  iconLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
});
