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
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";

import { setCircleId } from "@/lib/db";
import {
  createCircle,
  joinCircle,
  signInWithGoogle,
  updateDisplayName,
} from "../services/auth";
import { useAuthStore } from "../store/authStore";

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

  const [step, setStep] = useState<Step>(userId ? "name" : "login");
  const [displayName, setDisplayNameText] = useState("");
  const [circleName, setCircleName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isJoinStep = step === "join-circle";

  useEffect(() => {
    if (!userId || step !== "login") return;
    const t = setTimeout(() => {
      setStep("name");
      if (!displayName && storedDisplayName) {
        setDisplayNameText(storedDisplayName);
      }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, storedDisplayName]);

  async function handleGoogleSignIn() {
    setLoading(true);
    setError("");
    try {
      const data = await signInWithGoogle();
      // Null means the user cancelled the Google picker — stay on this step.
      if (data) {
        setStep("name");
      }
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
      setStep("create-circle");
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
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.contentInner}>
            <View style={[styles.brandArea, { paddingTop: topPadding + 24 }]}>
              <View style={styles.glowRingOuter} />
              <View style={styles.glowRingInner} />
              <BrandMark onDark animate={false} />
            </View>

            <View style={glassSheet()}>
              <View style={styles.sheetContent}>
                <View style={styles.steps}>
                  <View style={[styles.dot, styles.dotActive]} />
                  <View style={[styles.dot, step === "create-circle" || step === "join-circle" ? styles.dotActive : undefined]} />
                </View>
            {step === "login" ? (
              <>
                <View style={styles.iconChip}>
                  <Ionicons name="logo-google" size={22} color={GLASS_PURPLE} />
                </View>
                <Text style={styles.title}>Sign in to continue</Text>
                <GlassButton
                  variant="secondary"
                  icon="logo-google"
                  loading={loading}
                  disabled={loading}
                  onPress={handleGoogleSignIn}
                  accessibilityLabel="Continue with Google"
                >
                  Continue with Google
                </GlassButton>
                <Text style={styles.loginHelper}>
                  New to SafeCordon? Signing in with Google creates your account
                  automatically.
                </Text>
              </>
            ) : step === "name" ? (
              <>
                <View style={styles.iconChip}>
                  <Ionicons name="person-outline" size={22} color={GLASS_PURPLE} />
                </View>
                <Text style={styles.title}>What&apos;s your name?</Text>
                <GlassTextField
                  label="Display name"
                  icon="person-outline"
                  placeholder="Your name"
                  value={displayName}
                  onChangeText={setDisplayNameText}
                  autoCapitalize="words"
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={handleSaveName}
                  maxLength={50}
                  helper="This is how your circle sees you."
                />
                <GlassButton
                  variant="primary"
                  loading={loading}
                  disabled={loading || !displayName.trim()}
                  onPress={handleSaveName}
                  fullWidth
                >
                  {loading ? "Saving…" : "Continue"}
                </GlassButton>
              </>
            ) : (
              <>
                <Text style={styles.title}>
                  {isJoinStep
                    ? "Join a circle with an invite code."
                    : "Create or join a circle."}
                </Text>

                <View style={styles.segmented}>
                  <GlassButton
                    variant={step === "create-circle" ? "primary" : "secondary"}
                    onPress={() => {
                      setStep("create-circle");
                      setError("");
                    }}
                    disabled={loading}
                    fullWidth={false}
                    style={styles.segmentedButton}
                  >
                    Create
                  </GlassButton>
                  <GlassButton
                    variant={step === "join-circle" ? "primary" : "secondary"}
                    onPress={() => {
                      setStep("join-circle");
                      setError("");
                    }}
                    disabled={loading}
                    fullWidth={false}
                    style={styles.segmentedButton}
                  >
                    Join
                  </GlassButton>
                </View>

                {isJoinStep ? (
                  <>
                    <GlassTextField
                      label="Invite code"
                      icon="key-outline"
                      placeholder="8-char invite code"
                      value={inviteCode}
                      onChangeText={setInviteCode}
                      autoCapitalize="characters"
                      maxLength={8}
                      returnKeyType="done"
                      onSubmitEditing={handleJoinCircle}
                      helper="Ask a circle admin for their 8-character invite code."
                    />
                    <GlassButton
                      variant="primary"
                      loading={loading}
                      disabled={loading || inviteCode.length !== 8}
                      onPress={handleJoinCircle}
                      fullWidth
                    >
                      {loading ? "Joining…" : "Join circle"}
                    </GlassButton>
                  </>
                ) : (
                  <>
                    <GlassTextField
                      label="Circle name"
                      icon="people-outline"
                      placeholder="Circle name"
                      value={circleName}
                      onChangeText={setCircleName}
                      autoCapitalize="words"
                      returnKeyType="done"
                      onSubmitEditing={handleCreateCircle}
                      helper="This is the name your family sees on the map."
                    />
                    <GlassButton
                      variant="primary"
                      loading={loading}
                      disabled={loading || !circleName.trim()}
                      onPress={handleCreateCircle}
                      fullWidth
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
  steps: {
    flexDirection: "row",
    gap: 6,
    marginTop: 2,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(124, 58, 237, 0.20)",
  },
  dotActive: {
    backgroundColor: GLASS_PURPLE,
    width: 18,
    borderRadius: 3,
  },
  sheetContent: {
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 32,
    alignItems: "center",
    gap: 16,
  },
  iconChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 19,
    fontWeight: "600",
    color: GLASS_INK,
    textAlign: "center",
    marginBottom: 16,
    lineHeight: 24,
  },
  segmented: {
    flexDirection: "row",
    gap: 8,
    width: "100%",
    marginBottom: 20,
  },
  segmentedButton: {
    flex: 1,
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
});
