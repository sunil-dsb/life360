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
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  updateDisplayName,
} from "../services/auth";
import { useAuthStore } from "../store/authStore";

import {
  GlassButton,
  GlassTextField,
  SolidSurface,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
} from "@/shared/theme/glass";
import { BrandMark } from "../components/BrandMark";

type Step = "login" | "name" | "create-circle" | "join-circle";

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((s) => s.userId);
  const storedDisplayName = useAuthStore((s) => s.displayName);
  const setStoredDisplayName = useAuthStore((s) => s.setDisplayName);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);

  const [step, setStep] = useState<Step>(userId ? "name" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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

  async function handleSignIn() {
    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await signInWithEmail(email, password);
      setStep("name");
    } catch (err: any) {
      setError(err?.message || "Could not sign in. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp() {
    if (!email.trim() || !password) {
      setError("Please enter your email and password.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await signUpWithEmail(email, password, displayName.trim() || undefined);
      if (data.session) {
        setStep("name");
      } else {
        setError("Account created. Confirm your email, then sign in.");
      }
    } catch (err: any) {
      setError(err?.message || "Could not create account. Try again.");
    } finally {
      setLoading(false);
    }
  }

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
      <StatusBar style="dark" />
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
          <View style={[styles.contentInner, { paddingTop: topPadding }]}>
            <BrandMark compact animate={false} />

        <View style={styles.steps}>
          <View style={[styles.dot, styles.dotActive]} />
          <View style={[styles.dot, step === "create-circle" || step === "join-circle" ? styles.dotActive : undefined]} />
        </View>

        <SolidSurface style={styles.card} washColor="#FFFFFF">
          <View style={styles.cardContent}>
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
                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>or continue with email</Text>
                  <View style={styles.dividerLine} />
                </View>
                <GlassTextField
                  label="Email"
                  icon="mail-outline"
                  placeholder="you@example.com"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  returnKeyType="next"
                  maxLength={100}
                />
                <GlassTextField
                  label="Password"
                  icon="lock-closed-outline"
                  placeholder="Your password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  returnKeyType="done"
                  onSubmitEditing={handleSignIn}
                  maxLength={100}
                  helper="Test accounts only — most users sign in with Google."
                />
                <GlassTextField
                  label="Display name (for new account)"
                  icon="person-outline"
                  placeholder="Your name"
                  value={displayName}
                  onChangeText={setDisplayNameText}
                  autoCapitalize="words"
                  maxLength={50}
                />
                <GlassButton
                  variant="primary"
                  loading={loading}
                  disabled={loading || !email.trim() || !password}
                  onPress={handleSignIn}
                  fullWidth
                >
                  {loading ? "Signing in…" : "Sign in"}
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  loading={loading}
                  disabled={loading || !email.trim() || !password}
                  onPress={handleSignUp}
                  fullWidth
                >
                  Create account
                </GlassButton>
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
          </View>
        </SolidSurface>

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

        <View style={styles.spacer} />
      </View>
    </ScrollView>
  </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  contentInner: {
    alignItems: "center",
    width: "100%",
  },
  steps: {
    flexDirection: "row",
    gap: 6,
    marginTop: 20,
    marginBottom: 20,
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
  card: {
    width: "100%",
    maxWidth: 400,
    marginBottom: 12,
  },
  cardContent: {
    padding: 24,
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
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "rgba(26, 26, 30, 0.12)",
  },
  dividerText: {
    fontSize: 12,
    fontWeight: "600",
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
  spacer: {
    height: 40,
  },
});
