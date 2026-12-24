import { useCallback, useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";

import {
  ContentSwap,
  GlassButton,
  GlassTextField,
  KeyboardSafeView,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  useKeyboardFocusScroll,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RADIUS_MD,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import { setCircleId } from "@/lib/db";
import { useAuthStore } from "@/features/auth/store/authStore";
import { ScanQrButton } from "../components/ScanQrButton";
import { useInviteStore } from "../store/inviteStore";
import {
  joinCircleByCode,
  joinCircleByToken,
  previewInviteByToken,
  type InvitePreview,
} from "../services/invites";

type JoinCircleScreenProps = {
  /** When set (invite link / QR deep link), shows the preview + confirm step. */
  token?: string;
  /** Pre-filled manual code (e.g. from scanning a code-only QR). */
  initialCode?: string;
};

function JoinPreviewSkeleton() {
  return (
    <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
      <SkeletonGroup style={styles.skeletonCardBody}>
        <Skeleton width={32} height={32} radius={8} />
        <Skeleton width={190} height={20} radius={6} />
        <Skeleton width="100%" height={15} radius={5} />
        <Skeleton width="82%" height={15} radius={5} />
        <Skeleton width="100%" height={52} radius={GLASS_RADIUS_MD} />
        <Skeleton width="100%" height={48} radius={GLASS_RADIUS_MD} />
      </SkeletonGroup>
    </SolidSurface>
  );
}

export default function JoinCircleScreen({ token, initialCode }: JoinCircleScreenProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scheduleScroll = useKeyboardFocusScroll(scrollRef);

  const status = useAuthStore((s) => s.status);
  const userId = useAuthStore((s) => s.userId);
  const displayName = useAuthStore((s) => s.displayName);
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);

  const setPendingToken = useInviteStore((s) => s.setPendingToken);
  const scannedCode = useInviteStore((s) => s.scannedCode);
  const setScannedCode = useInviteStore((s) => s.setScannedCode);

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(!!token);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [code, setCode] = useState(initialCode ?? "");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");

  const trimmedCode = code.trim().toUpperCase();
  const codeValid = trimmedCode.length >= 6 && trimmedCode.length <= 8;

  // Remember the token so the join resumes after sign-in / naming.
  useEffect(() => {
    if (token) setPendingToken(token);
  }, [token, setPendingToken]);

  // Fill the field with a code returned by the QR scanner, then clear it so
  // it is consumed once.
  useEffect(() => {
    if (!scannedCode) return;
    const timer = setTimeout(() => {
      setCode(scannedCode.toUpperCase());
      setJoinError("");
      setScannedCode(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [scannedCode, setScannedCode]);

  const loadPreview = useCallback(async () => {
    if (!token) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await previewInviteByToken(token);
      setPreview(result);
    } catch {
      setPreview(null);
      setPreviewError("Couldn't load this invite. Check your connection and try again.");
    } finally {
      setPreviewLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await previewInviteByToken(token);
        if (!cancelled) setPreview(result);
      } catch {
        if (!cancelled) {
          setPreview(null);
          setPreviewError("Could not load this invite. Check your connection and try again.");
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const finishJoin = useCallback(
    async (circleId: string) => {
      await setCircleId(circleId);
      setActiveCircleId(circleId);
      setPendingToken(null);
      // Replacing with "/" lets the index route redirect to a freshly
      // mounted map for the new circle (same pattern as leaving a circle).
      router.replace("/");
    },
    [router, setActiveCircleId, setPendingToken]
  );

  const handleJoinByToken = async () => {
    if (!token || joining) return;
    setJoining(true);
    setJoinError("");
    try {
      const circle = await joinCircleByToken(token);
      await finishJoin(circle.id);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Could not join this circle.");
      setJoining(false);
    }
  };

  const handleJoinByCode = async () => {
    if (joining || !codeValid) return;
    if (!userId) {
      setJoinError("Please sign in first.");
      return;
    }
    setJoining(true);
    setJoinError("");
    try {
      const circle = await joinCircleByCode(trimmedCode);
      await finishJoin(circle.id);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Could not join circle. Try again.");
      setJoining(false);
    }
  };

  const handleNotNow = () => {
    setPendingToken(null);
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(hasCompletedOnboarding ? "/map" : "/");
    }
  };

  const goToManualEntry = () => {
    setPendingToken(null);
    router.replace("/join-circle");
  };

  // --- Token mode (invite link / QR) ---------------------------------------
  if (token) {
    const needsSignIn = status === "ready" && !userId;
    const needsName = status === "ready" && !!userId && !displayName;
    const tokenState =
      status !== "ready" || previewLoading
        ? "loading"
        : needsSignIn
          ? "signin"
          : needsName
            ? "name"
            : previewError
              ? "error"
              : !preview?.isValid
                ? "invalid"
                : "join";

    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 },
          ]}
        >
          <Text style={styles.headline}>Join a circle</Text>

          <ContentSwap stateKey={tokenState}>
          {tokenState === "loading" ? (
            <JoinPreviewSkeleton />
          ) : needsSignIn ? (
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <Ionicons name="person-outline" size={32} color={GLASS_PURPLE} />
              <Text style={styles.cardTitle}>Sign in to join</Text>
              <Text style={styles.cardBody}>
                You were invited to{" "}
                {preview?.isValid && preview.circleName
                  ? `"${preview.circleName}"`
                  : "a circle"}
                . Sign in with Google and you can accept the invite right after.
              </Text>
              <GlassButton
                variant="primary"
                icon="logo-google"
                height={52}
                radius={GLASS_RADIUS_MD}
                onPress={() => router.replace("/")}
                accessibilityLabel="Sign in"
              >
                Continue with Google
              </GlassButton>
              <GlassButton
                variant="secondary"
                height={48}
                radius={GLASS_RADIUS_MD}
                onPress={goToManualEntry}
                accessibilityLabel="Enter a code instead"
              >
                Enter a code instead
              </GlassButton>
            </SolidSurface>
          ) : needsName ? (
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <Ionicons name="create-outline" size={32} color={GLASS_PURPLE} />
              <Text style={styles.cardTitle}>One quick step</Text>
              <Text style={styles.cardBody}>
                Add the name your circle will see you by, then you can accept
                this invite.
              </Text>
              <GlassButton
                variant="primary"
                height={52}
                radius={GLASS_RADIUS_MD}
                onPress={() => router.replace("/")}
                accessibilityLabel="Add your name"
              >
                Add your name
              </GlassButton>
            </SolidSurface>
          ) : previewError ? (
            <ErrorNotice
              title="Couldn't load this invite"
              message={previewError}
              onRetry={() => void loadPreview()}
            />
          ) : !preview?.isValid ? (
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <Ionicons name="alert-circle-outline" size={32} color={GLASS_RED} />
              <Text style={styles.cardTitle}>Invite no longer valid</Text>
              <Text style={styles.cardBody}>
                This link has expired or was revoked by a circle admin. Ask
                them for a fresh invite, or enter a code manually.
              </Text>
              <GlassButton
                variant="primary"
                height={52}
                radius={GLASS_RADIUS_MD}
                onPress={goToManualEntry}
                accessibilityLabel="Enter a code instead"
              >
                Enter a code instead
              </GlassButton>
              <GlassButton
                variant="secondary"
                height={48}
                radius={GLASS_RADIUS_MD}
                onPress={handleNotNow}
                accessibilityLabel="Not now"
              >
                Not now
              </GlassButton>
            </SolidSurface>
          ) : (
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <Ionicons name="people-outline" size={32} color={GLASS_PURPLE} />
              <Text style={styles.cardTitle}>
                {`Join "${preview.circleName}"?`}
              </Text>
              <Text style={styles.cardBody}>
                Members of this circle will see you on their map, and you
                will see theirs.
              </Text>
              {joinError ? <Text style={styles.errorText}>{joinError}</Text> : null}
              <GlassButton
                variant="primary"
                icon="checkmark"
                height={52}
                radius={GLASS_RADIUS_MD}
                loading={joining}
                disabled={joining}
                onPress={() => void handleJoinByToken()}
                accessibilityLabel={`Join ${preview.circleName}`}
              >
                {joining ? "Joining…" : "Join circle"}
              </GlassButton>
              <GlassButton
                variant="secondary"
                height={48}
                radius={GLASS_RADIUS_MD}
                onPress={handleNotNow}
                disabled={joining}
                accessibilityLabel="Not now"
              >
                Not now
              </GlassButton>
            </SolidSurface>
          )}
          </ContentSwap>
        </ScrollView>
      </View>
    );
  }

  // --- Manual mode ----------------------------------------------------------
  return (
    <KeyboardSafeView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={styles.headline}>Join a circle</Text>
        <Text style={styles.subtitle}>
          Enter the code from your circle admin, or scan their invite QR code.
        </Text>

        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <GlassTextField
            label="Invite code"
            icon="key-outline"
            placeholder="8-char invite code"
            value={code}
            onChangeText={(value) => {
              setCode(value.toUpperCase());
              setJoinError("");
            }}
            onFocus={() => scheduleScroll(80)}
            autoCapitalize="characters"
            maxLength={8}
            returnKeyType="done"
            onSubmitEditing={() => void handleJoinByCode()}
            helper="Enter your admin's code, or tap Scan QR."
            trailing={
              <ScanQrButton
                onPress={() => router.push("/scan-qr")}
                disabled={joining}
              />
            }
          />
          {joinError ? <Text style={styles.errorText}>{joinError}</Text> : null}
          <GlassButton
            variant="primary"
            icon="people-outline"
            height={54}
            radius={GLASS_RADIUS_MD}
            loading={joining}
            disabled={joining || !codeValid}
            onPress={() => void handleJoinByCode()}
            accessibilityLabel="Join circle with code"
          >
            {joining ? "Joining…" : "Join circle"}
          </GlassButton>
          {router.canGoBack() && (
            <GlassButton
              variant="secondary"
              height={48}
              radius={GLASS_RADIUS_MD}
              onPress={handleNotNow}
              disabled={joining}
              accessibilityLabel="Cancel"
            >
              Cancel
            </GlassButton>
          )}
        </SolidSurface>
      </ScrollView>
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
    paddingHorizontal: 20,
    gap: 16,
  },
  headline: {
    fontSize: 26,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 15,
    color: GLASS_INK_MUTED,
    lineHeight: 21,
    marginTop: -8,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 64,
  },
  card: {
    padding: 24,
    gap: 16,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: GLASS_INK,
  },
  cardBody: {
    fontSize: 15,
    color: GLASS_INK_MUTED,
    lineHeight: 21,
  },
  errorText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_RED,
    lineHeight: 19,
  },
  skeletonCardBody: {
    gap: 16,
  },
});
