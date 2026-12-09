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
import { useState } from "react";

import {
  setDisplayName,
  setCircleId,
  saveUserCircle,
  getDeviceId,
} from "@/lib/db";
import { APP_CONFIG } from "@/lib/config";
import { registerDevice, createCircle, joinCircle } from "../services/auth";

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

type Step = "name" | "create-circle" | "join-circle";

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>("name");
  const [displayName, setDisplayNameText] = useState("");
  const [circleName, setCircleName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isJoinStep = step === "join-circle";

  async function handleSaveName() {
    if (!displayName.trim()) {
      setError("Please enter your display name.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const deviceId = await getDeviceId();
      if (!deviceId) throw new Error("Missing device identity.");
      await registerDevice(deviceId, displayName.trim());
      await setDisplayName(displayName.trim());
      setStep("create-circle");
    } catch (err: any) {
      setError(
        err?.message ||
          `Can't reach the server at ${APP_CONFIG.apiBase}. Is the backend running and the phone connected over USB (adb reverse tcp:3000 tcp:3000)?`
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateCircle() {
    if (!circleName.trim()) {
      setError("Please enter a circle name.");
      return;
    }
    const deviceId = await getDeviceId();
    if (!deviceId) {
      setError("Missing device identity. Restart onboarding.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const circle = await createCircle(circleName.trim(), deviceId);
      if (!circle?.id) {
        setError("Failed to create circle.");
        return;
      }
      await setCircleId(circle.id);
      await saveUserCircle({
        id: circle.id,
        name: circle.name,
        inviteCode: circle.inviteCode,
      });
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
    const deviceId = await getDeviceId();
    if (!deviceId) {
      setError("Missing device identity. Restart onboarding.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await joinCircle(deviceId, code);
      const circle = result.circle;
      if (!circle?.id) {
        setError("Invalid invite code.");
        return;
      }
      await setCircleId(circle.id);
      await saveUserCircle({
        id: circle.id,
        name: circle.name,
        inviteCode: circle.inviteCode,
      });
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
          <View style={styles.dot} />
        </View>

        {/* Card: solid white surface with shadow */}
        <SolidSurface style={styles.card} washColor="#FFFFFF">
          <View style={styles.cardContent}>
            {step === "name" ? (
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
                      placeholder="6-char invite code"
                      value={inviteCode}
                      onChangeText={setInviteCode}
                      autoCapitalize="characters"
                      maxLength={6}
                      returnKeyType="done"
                      onSubmitEditing={handleJoinCircle}
                      helper="Ask a circle admin for their 6-character invite code."
                    />
                    <GlassButton
                      variant="primary"
                      loading={loading}
                      disabled={loading || inviteCode.length !== 6}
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

            {/* Error slot — always reserved */}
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

        {step !== "name" && (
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
