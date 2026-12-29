import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { setCircleId } from "@/lib/db";
import {
  createCircle,
  joinCircle,
  signInWithEmailPassword,
  signInWithGoogle,
  updateDisplayName,
} from "../services/auth";
import { useAuthStore } from "../store/authStore";
import { usePermissionStore } from "@/features/permissions/store/permissionStore";
import { useInviteStore } from "@/features/circles/store/inviteStore";
import { PermissionStepper } from "@/features/permissions/components/PermissionStepper";
import {
  DEFAULT_CIRCLE_ICON,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import { updateCircleIcon } from "@/features/circles/services/circles";

import {
  AnimatedHeightView,
  GlassButton,
  GlassTextField,
  KeyboardSafeView,
  Reveal,
  useKeyboardFocusScroll,
} from "@/shared/components";
import { useReduceMotionEnabled } from "@/shared/hooks/useReduceMotionEnabled";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
  glassSheet,
} from "@/shared/theme/glass";
import { BrandMark } from "../components/BrandMark";
import { FloatingPin } from "../components/FloatingPin";
import { OnboardingCircleStep } from "../components/OnboardingCircleStep";
import { OnboardingProgress } from "../components/OnboardingProgress";

const BRAND_PURPLE = "#240047"; // matches native splash / BootSplash background

type Step = "login" | "name" | "create-circle" | "join-circle" | "permissions";

export default function OnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotionEnabled();
  const userId = useAuthStore((s) => s.userId);
  const storedDisplayName = useAuthStore((s) => s.displayName);
  const setStoredDisplayName = useAuthStore((s) => s.setDisplayName);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);
  const pendingInviteToken = useInviteStore((s) => s.pendingToken);
  const scannedCode = useInviteStore((s) => s.scannedCode);
  const setScannedCode = useInviteStore((s) => s.setScannedCode);
  const inviteRedirectHandledRef = useRef(false);

  const [step, setStep] = useState<Step>(userId ? "name" : "login");
  const [emailMode, setEmailMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayNameText] = useState("");
  const [circleName, setCircleName] = useState("");
  const [circleIcon, setCircleIcon] = useState<CircleIcon>(DEFAULT_CIRCLE_ICON);
  const [inviteCode, setInviteCode] = useState("");
  const [onboardingCircleId, setOnboardingCircleId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const isJoinStep = step === "join-circle";
  const isCircleStep = step === "create-circle" || isJoinStep;
  const isPermissionsStep = step === "permissions";
  const isCompactStep =
    isCircleStep || isPermissionsStep || (step === "login" && emailMode);
  const trimmedInviteCode = inviteCode.trim().toUpperCase();
  const inviteCodeValid =
    trimmedInviteCode.length >= 6 && trimmedInviteCode.length <= 8;

  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const scheduleFocusScroll = useKeyboardFocusScroll(scrollViewRef);
  const handleFieldFocus = useCallback(() => {
    scheduleFocusScroll("end");
  }, [scheduleFocusScroll]);
  const handleChangeName = useCallback(() => {
    Keyboard.dismiss();
    setDisplayNameText(storedDisplayName ?? "");
    setError("");
    setStep("name");
  }, [storedDisplayName]);
  const handleModeChange = useCallback((mode: "create" | "join") => {
    Keyboard.dismiss();
    setError("");
    setStep(mode === "join" ? "join-circle" : "create-circle");
  }, []);

  // Soft breathing pulse behind the full brand mark (login / name steps).
  const ringPulse = useSharedValue(reduceMotion || isCompactStep ? 1 : 0);
  useEffect(() => {
    if (reduceMotion || isCompactStep) {
      ringPulse.value = 1;
      return;
    }
    ringPulse.value = 0;
    ringPulse.value = withRepeat(
      withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
    return () => cancelAnimation(ringPulse);
  }, [isCompactStep, reduceMotion, ringPulse]);
  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + ringPulse.value * 0.05 }],
    opacity: 0.82 + ringPulse.value * 0.18,
  }));

  // A QR scan started from the Join step returns here with a code to prefill.
  useEffect(() => {
    if (!scannedCode) return;
    const timer = setTimeout(() => {
      setInviteCode(scannedCode.toUpperCase());
      setError("");
      setStep("join-circle");
      setScannedCode(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [scannedCode, setScannedCode]);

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

  async function handleEmailSignIn() {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Please enter both email and password.");
      return;
    }
    Keyboard.dismiss();
    setLoading(true);
    setError("");
    try {
      await signInWithEmailPassword(trimmedEmail, password);
      setPassword("");
    } catch (err: any) {
      setError(err?.message || "Could not sign in with email. Try again.");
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

  async function continueAfterCircle(circleId: string) {
    await setCircleId(circleId);
    if (usePermissionStore.getState().setupDone) {
      setActiveCircleId(circleId);
      router.replace("/map");
      return;
    }
    setOnboardingCircleId(circleId);
    Keyboard.dismiss();
    setError("");
    setStep("permissions");
  }

  async function handlePermissionsFinished() {
    if (!onboardingCircleId) return;
    setActiveCircleId(onboardingCircleId);
    router.replace("/map");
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
      await continueAfterCircle(circle.id);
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
    if (code.length < 6) {
      setError("Please enter a valid invite code.");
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
      await continueAfterCircle(circle.id);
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
      <KeyboardSafeView style={styles.flex}>
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.contentInner}>
            <View
              style={[
                styles.brandArea,
                isCompactStep && styles.brandAreaCompact,
                { paddingTop: topPadding + (isCompactStep ? 8 : 24) },
              ]}
            >
              {!isCompactStep && (
                <>
                  <Animated.View
                    style={[styles.glowRingOuter, ringStyle]}
                  />
                  <Animated.View
                    style={[styles.glowRingInner, ringStyle]}
                  />
                </>
              )}
              <Reveal
                key={isCompactStep ? "compact" : "full"}
                reduceMotion={reduceMotion}
                initialScale={0.92}
                offsetY={10}
                duration={420}
              >
                <BrandMark compact={isCompactStep} onDark />
              </Reveal>
              {!isCompactStep && (
                <>
                  <FloatingPin
                    style={styles.decoPin1}
                    delay={0}
                    reduceMotion={reduceMotion}
                  >
                    <Text style={styles.decoPinText}>M</Text>
                  </FloatingPin>
                  <FloatingPin
                    style={styles.decoPin2}
                    delay={320}
                    reduceMotion={reduceMotion}
                  >
                    <Text style={styles.decoPinText}>S</Text>
                  </FloatingPin>
                  <FloatingPin
                    style={styles.decoPin3}
                    delay={640}
                    reduceMotion={reduceMotion}
                  >
                    <Text style={styles.decoPinText}>A</Text>
                  </FloatingPin>
                </>
              )}
            </View>

            <View style={glassSheet()}>
              <AnimatedHeightView contentStyle={styles.sheetContent}>
                <OnboardingProgress
                  activeIndex={isPermissionsStep ? 3 : isCircleStep ? 2 : 1}
                  reduceMotion={reduceMotion}
                />

                {isPermissionsStep && onboardingCircleId ? (
                  <PermissionStepper
                    reduceMotion={reduceMotion}
                    onFinish={handlePermissionsFinished}
                  />
                ) : step === "login" ? (
                  emailMode ? (
                    <>
                      <Reveal reduceMotion={reduceMotion} delay={20}>
                        <Text style={styles.headline}>Sign in with email</Text>
                      </Reveal>
                      <Reveal
                        reduceMotion={reduceMotion}
                        delay={60}
                        offsetY={10}
                        style={styles.subtitleWrap}
                      >
                        <Text style={styles.subtitle}>
                          Use an account created for you in SafeCordon.
                        </Text>
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={100} offsetY={12}>
                        <GlassTextField
                          label="Email"
                          icon="mail-outline"
                          placeholder="name@example.com"
                          value={email}
                          onChangeText={(text) => {
                            setEmail(text);
                            setError("");
                          }}
                          onFocus={handleFieldFocus}
                          autoCapitalize="none"
                          autoCorrect={false}
                          keyboardType="email-address"
                          textContentType="emailAddress"
                          returnKeyType="next"
                          editable={!loading}
                        />
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={130} offsetY={12}>
                        <GlassTextField
                          label="Password"
                          icon="lock-closed-outline"
                          placeholder="Enter password"
                          value={password}
                          onChangeText={(text) => {
                            setPassword(text);
                            setError("");
                          }}
                          onFocus={handleFieldFocus}
                          autoCapitalize="none"
                          autoCorrect={false}
                          secureTextEntry={!showPassword}
                          textContentType="password"
                          returnKeyType="done"
                          onSubmitEditing={handleEmailSignIn}
                          editable={!loading}
                          trailing={
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={
                                showPassword ? "Hide password" : "Show password"
                              }
                              hitSlop={10}
                              onPress={() => setShowPassword((v) => !v)}
                              style={styles.passwordToggle}
                            >
                              <Ionicons
                                name={showPassword ? "eye-off-outline" : "eye-outline"}
                                size={20}
                                color={GLASS_INK_MUTED}
                              />
                            </Pressable>
                          }
                        />
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={160} offsetY={12}>
                        <GlassButton
                          variant="primary"
                          loading={loading}
                          disabled={loading || !email.trim() || !password}
                          onPress={handleEmailSignIn}
                          height={54}
                          radius={999}
                          accessibilityLabel="Sign in with email and password"
                        >
                          {loading ? "Signing in..." : "Sign in"}
                        </GlassButton>
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={190} offsetY={8}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Back to Google sign-in"
                          disabled={loading}
                          onPress={() => {
                            Keyboard.dismiss();
                            setError("");
                            setShowPassword(false);
                            setEmailMode(false);
                          }}
                          style={({ pressed }) => [
                            styles.switchAuthBtn,
                            pressed && styles.switchAuthBtnPressed,
                          ]}
                        >
                          <Ionicons
                            name="arrow-back-outline"
                            size={15}
                            color={GLASS_PURPLE}
                          />
                          <Text style={styles.switchAuthText}>
                            Back to Google sign-in
                          </Text>
                        </Pressable>
                      </Reveal>
                    </>
                  ) : (
                    <>
                      <Reveal reduceMotion={reduceMotion} delay={20}>
                        <Text style={styles.headline}>Welcome to SafeCordon</Text>
                      </Reveal>
                      <Reveal
                        reduceMotion={reduceMotion}
                        delay={70}
                        offsetY={10}
                        style={styles.subtitleWrap}
                      >
                        <Text style={styles.subtitle}>
                          See your family on the map , live, private, only for your circle.
                        </Text>
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={120} offsetY={12}>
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
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={170} offsetY={8}>
                        <Text style={styles.loginHelper}>
                          New here? Signing in creates your account automatically.
                        </Text>
                      </Reveal>
                      <Reveal reduceMotion={reduceMotion} delay={200} offsetY={8}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Sign in with email and password"
                          disabled={loading}
                          onPress={() => {
                            setError("");
                            setEmailMode(true);
                          }}
                          style={({ pressed }) => [
                            styles.switchAuthBtn,
                            pressed && styles.switchAuthBtnPressed,
                          ]}
                        >
                          <Ionicons
                            name="mail-outline"
                            size={15}
                            color={GLASS_PURPLE}
                          />
                          <Text style={styles.switchAuthText}>
                            Sign in with email &amp; password
                          </Text>
                        </Pressable>
                      </Reveal>
                    </>
                  )
                ) : step === "name" ? (
                  <>
                    <Reveal reduceMotion={reduceMotion} delay={20}>
                      <Text style={styles.headline}>
                        What should your circle call you?
                      </Text>
                    </Reveal>
                    <Reveal
                      reduceMotion={reduceMotion}
                      delay={70}
                      offsetY={10}
                      style={styles.subtitleWrap}
                    >
                      <Text style={styles.subtitle}>
                        This is how your family sees you on the map.
                      </Text>
                    </Reveal>
                    <Reveal reduceMotion={reduceMotion} delay={120} offsetY={12}>
                      <GlassTextField
                        label="Display name"
                        icon="person-outline"
                        placeholder="Your name"
                        value={displayName}
                        onChangeText={(text) => {
                          setDisplayNameText(text);
                          setError("");
                        }}
                        onFocus={handleFieldFocus}
                        autoCapitalize="words"
                        autoFocus
                        returnKeyType="done"
                        onSubmitEditing={handleSaveName}
                        maxLength={50}
                        helper="Shown to your circle members only."
                      />
                    </Reveal>
                    <Reveal reduceMotion={reduceMotion} delay={170} offsetY={12}>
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
                    </Reveal>
                  </>
                ) : (
                  <OnboardingCircleStep
                    mode={isJoinStep ? "join" : "create"}
                    onChangeMode={handleModeChange}
                    onBack={handleChangeName}
                    reduceMotion={reduceMotion}
                    loading={loading}
                    circleName={circleName}
                    onCircleNameChange={(text) => {
                      setCircleName(text);
                      setError("");
                    }}
                    circleIcon={circleIcon}
                    onSelectCircleIcon={setCircleIcon}
                    onCreateCircle={handleCreateCircle}
                    inviteCode={inviteCode}
                    onInviteCodeChange={(text) => {
                      setInviteCode(text.toUpperCase());
                      setError("");
                    }}
                    inviteCodeValid={inviteCodeValid}
                    onJoinCircle={handleJoinCircle}
                    onScanQr={() => router.push("/scan-qr")}
                    onFieldFocus={handleFieldFocus}
                  />
                )}

                {error ? (
                  <Reveal
                    key={error}
                    reduceMotion={reduceMotion}
                    offsetX={0}
                    offsetY={-8}
                    duration={220}
                    style={styles.errorBannerWrap}
                  >
                    <View style={styles.errorBanner}>
                      <View style={styles.errorBannerIcon}>
                        <Ionicons
                          name="alert-circle-outline"
                          size={16}
                          color={GLASS_RED}
                        />
                      </View>
                      <Text style={styles.errorBannerText}>{error}</Text>
                    </View>
                  </Reveal>
                ) : null}
              </AnimatedHeightView>
            </View>
          </View>
        </ScrollView>
      </KeyboardSafeView>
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
  brandAreaCompact: {
    paddingBottom: 16,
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
  decoPin1: {
    position: "absolute",
    top: "18%",
    left: "14%",
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    backgroundColor: "#7C3AED",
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
  subtitleWrap: {
    marginTop: -8,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
  },
  loginHelper: {
    alignSelf: "stretch",
    textAlign: "center",
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  switchAuthBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignSelf: "center",
  },
  switchAuthBtnPressed: {
    opacity: 0.65,
  },
  switchAuthText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  passwordToggle: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  errorBannerWrap: {
    width: "100%",
    marginTop: 12,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: GLASS_RADIUS_MD,
    padding: 12,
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
});
