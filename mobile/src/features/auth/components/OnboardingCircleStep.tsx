import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { CircleIconPicker } from "@/features/circles/components/CircleIconPicker";
import { ScanQrButton } from "@/features/circles/components/ScanQrButton";
import type { CircleIcon } from "@/features/circles/constants/circleIcons";
import {
  GlassButton,
  GlassTextField,
  PressScale,
  Reveal,
} from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";

export type OnboardingCircleMode = "create" | "join";

/** Gap between the Create and Join pages so the off-screen page never peeks in. */
const PAGE_GAP = 16;

type OnboardingCircleStepProps = {
  mode: OnboardingCircleMode;
  onChangeMode: (mode: OnboardingCircleMode) => void;
  onBack: () => void;
  reduceMotion: boolean;
  loading: boolean;
  circleName: string;
  onCircleNameChange: (text: string) => void;
  circleIcon: CircleIcon;
  onSelectCircleIcon: (icon: CircleIcon) => void;
  onCreateCircle: () => void;
  inviteCode: string;
  onInviteCodeChange: (text: string) => void;
  inviteCodeValid: boolean;
  onJoinCircle: () => void;
  onScanQr: () => void;
  onFieldFocus: () => void;
};

/**
 * The Create / Join circle onboarding step: animated segmented switch,
 * directionally sliding form pages with a height-morphing viewport, and
 * staggered entrance reveals.
 */
export function OnboardingCircleStep({
  mode,
  onChangeMode,
  onBack,
  reduceMotion,
  loading,
  circleName,
  onCircleNameChange,
  circleIcon,
  onSelectCircleIcon,
  onCreateCircle,
  inviteCode,
  onInviteCodeChange,
  inviteCodeValid,
  onJoinCircle,
  onScanQr,
  onFieldFocus,
}: OnboardingCircleStepProps) {
  const { width: windowWidth } = useWindowDimensions();
  // Sheet content has 24dp horizontal padding on each side.
  const [pageWidth, setPageWidth] = useState(Math.max(0, windowWidth - 48));
  const [createHeight, setCreateHeight] = useState(0);
  const [joinHeight, setJoinHeight] = useState(0);
  const heightsReady = createHeight > 0 && joinHeight > 0;

  const progress = useSharedValue(mode === "join" ? 1 : 0);
  // Layout-derived values mirrored into shared values so the animated styles
  // read them from the UI runtime without web-only dependency arrays.
  const pageWidthAnim = useSharedValue(pageWidth);
  const createHeightAnim = useSharedValue(createHeight);
  const joinHeightAnim = useSharedValue(joinHeight);

  useEffect(() => {
    const target = mode === "join" ? 1 : 0;
    if (reduceMotion) {
      progress.value = target;
      return;
    }
    progress.value = withTiming(target, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
    });
  }, [mode, progress, reduceMotion]);

  useEffect(() => {
    // Shared values are mutable by design in Reanimated; the compiler's
    // immutability rule cannot see that (same pattern as PlacesScreen).
    pageWidthAnim.value = pageWidth;
  }, [pageWidth, pageWidthAnim]);

  useEffect(() => {
    createHeightAnim.value = createHeight;
    joinHeightAnim.value = joinHeight;
  }, [createHeight, createHeightAnim, joinHeight, joinHeightAnim]);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    setPageWidth((prev) =>
      Math.abs(prev - nextWidth) > 0.5 ? nextWidth : prev
    );
  }, []);

  const handleCreateLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    setCreateHeight((prev) => (Math.abs(prev - next) > 0.5 ? next : prev));
  }, []);

  const handleJoinLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    setJoinHeight((prev) => (Math.abs(prev - next) > 0.5 ? next : prev));
  }, []);

  const trackStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -progress.value * (pageWidthAnim.value + PAGE_GAP) },
    ],
  }));
  const viewportStyle = useAnimatedStyle(() => ({
    height:
      createHeightAnim.value +
      (joinHeightAnim.value - createHeightAnim.value) * progress.value,
  }));
  const createLabelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [0, 1],
      [GLASS_INK, GLASS_INK_MUTED]
    ),
  }));
  const joinLabelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [0, 1],
      [GLASS_INK_MUTED, GLASS_INK]
    ),
  }));

  const thumbWidth = Math.max(0, (pageWidth - 8) / 2);
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.value * Math.max(0, (pageWidthAnim.value - 8) / 2) },
    ],
  }));

  const handleCreatePress = useCallback(
    () => onChangeMode("create"),
    [onChangeMode]
  );
  const handleJoinPress = useCallback(() => onChangeMode("join"), [onChangeMode]);

  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <Reveal reduceMotion={reduceMotion} offsetX={-8} offsetY={0} duration={260}>
          <PressScale
            style={styles.backButton}
            onPress={onBack}
            disabled={loading}
            reduceMotion={reduceMotion}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Back to display name"
          >
            <Ionicons name="chevron-back" size={22} color={GLASS_INK} />
          </PressScale>
        </Reveal>
        <Reveal
          key={mode}
          style={styles.headlineFlex}
          reduceMotion={reduceMotion}
          delay={30}
          offsetX={mode === "join" ? 12 : -12}
          offsetY={0}
          duration={240}
        >
          <Text style={styles.headline}>
            {mode === "join" ? "Join your circle" : "Create your circle"}
          </Text>
        </Reveal>
      </View>

      <Reveal
        key={`subtitle-${mode}`}
        style={styles.subtitleWrap}
        reduceMotion={reduceMotion}
        delay={70}
        offsetX={mode === "join" ? 12 : -12}
        offsetY={0}
        duration={240}
      >
        <Text style={styles.subtitle}>
          {mode === "join"
            ? "Ask your circle admin for their code or QR invite."
            : "Your private map for family , only people you invite see it."}
        </Text>
      </Reveal>

      <Reveal reduceMotion={reduceMotion} delay={100} offsetY={10}>
        <View style={styles.segmented}>
          {thumbWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[styles.segmentThumb, { width: thumbWidth }, thumbStyle]}
            />
          )}
          <PressScale
            containerStyle={styles.segmentCell}
            style={styles.segmentOption}
            onPress={handleCreatePress}
            disabled={loading}
            reduceMotion={reduceMotion}
            accessibilityRole="button"
            accessibilityLabel="Create a circle"
            accessibilityState={{ selected: mode === "create" }}
          >
            <Animated.Text style={[styles.segmentText, createLabelStyle]}>
              Create
            </Animated.Text>
          </PressScale>
          <PressScale
            containerStyle={styles.segmentCell}
            style={styles.segmentOption}
            onPress={handleJoinPress}
            disabled={loading}
            reduceMotion={reduceMotion}
            accessibilityRole="button"
            accessibilityLabel="Join a circle"
            accessibilityState={{ selected: mode === "join" }}
          >
            <Animated.Text style={[styles.segmentText, joinLabelStyle]}>
              Join
            </Animated.Text>
          </PressScale>
        </View>
      </Reveal>

      <Reveal reduceMotion={reduceMotion} delay={140} offsetY={14}>
        <Animated.View
          onLayout={handleViewportLayout}
          style={[styles.formViewport, heightsReady ? viewportStyle : null]}
        >
          <Animated.View
            style={[
              styles.formTrack,
              { width: pageWidth * 2 + PAGE_GAP },
              trackStyle,
            ]}
          >
            <View
              style={[styles.formPage, { width: pageWidth }]}
              onLayout={handleCreateLayout}
              pointerEvents={mode === "create" ? "auto" : "none"}
              importantForAccessibility={
                mode === "create" ? "auto" : "no-hide-descendants"
              }
              accessibilityElementsHidden={mode !== "create"}
            >
              <Reveal reduceMotion={reduceMotion} delay={50} offsetY={10}>
                <GlassTextField
                  label="Circle name"
                  icon={circleIcon}
                  placeholder="Circle name"
                  value={circleName}
                  onChangeText={onCircleNameChange}
                  onFocus={onFieldFocus}
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={onCreateCircle}
                  helper="This is the name your family sees on the map."
                  editable={!loading && mode === "create"}
                />
              </Reveal>
              <Reveal reduceMotion={reduceMotion} delay={110} offsetY={10}>
                <View style={styles.iconSection}>
                  <Text style={styles.iconLabel}>Circle icon</Text>
                  <CircleIconPicker
                    value={circleIcon}
                    onSelect={onSelectCircleIcon}
                    disabled={loading}
                    animated
                    reduceMotion={reduceMotion}
                  />
                </View>
              </Reveal>
              <Reveal reduceMotion={reduceMotion} delay={170} offsetY={10}>
                <GlassButton
                  variant="primary"
                  loading={loading}
                  disabled={loading || !circleName.trim()}
                  onPress={onCreateCircle}
                  height={56}
                  radius={999}
                >
                  {loading ? "Creating…" : "Create circle"}
                </GlassButton>
              </Reveal>
            </View>

            <View
              style={[styles.formPage, { width: pageWidth }]}
              onLayout={handleJoinLayout}
              pointerEvents={mode === "join" ? "auto" : "none"}
              importantForAccessibility={
                mode === "join" ? "auto" : "no-hide-descendants"
              }
              accessibilityElementsHidden={mode !== "join"}
            >
              <Reveal reduceMotion={reduceMotion} delay={50} offsetY={10}>
                <GlassTextField
                  label="Invite code"
                  icon="key-outline"
                  placeholder="8-char code"
                  value={inviteCode}
                  onChangeText={onInviteCodeChange}
                  onFocus={onFieldFocus}
                  autoCapitalize="characters"
                  maxLength={8}
                  returnKeyType="done"
                  onSubmitEditing={onJoinCircle}
                  helper="Enter the 8-character code, or tap Scan QR."
                  editable={!loading && mode === "join"}
                  trailing={
                    <ScanQrButton
                      onPress={onScanQr}
                      disabled={loading}
                      reduceMotion={reduceMotion}
                    />
                  }
                />
              </Reveal>
              <Reveal reduceMotion={reduceMotion} delay={110} offsetY={10}>
                <GlassButton
                  variant="primary"
                  loading={loading}
                  disabled={loading || !inviteCodeValid}
                  onPress={onJoinCircle}
                  height={56}
                  radius={999}
                >
                  {loading ? "Joining…" : "Join circle"}
                </GlassButton>
              </Reveal>
            </View>
          </Animated.View>
        </Animated.View>
      </Reveal>
    </View>
  );
}

export default OnboardingCircleStep;

const styles = StyleSheet.create({
  root: {
    width: "100%",
    gap: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    width: "100%",
  },
  headlineFlex: {
    flex: 1,
  },
  headline: {
    fontSize: 26,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.4,
    lineHeight: 32,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  subtitleWrap: {
    marginTop: -8,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
  },
  segmented: {
    flexDirection: "row",
    width: "100%",
    padding: 4,
    borderRadius: 999,
    backgroundColor: "rgba(26, 26, 30, 0.06)",
    position: "relative",
  },
  segmentThumb: {
    position: "absolute",
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(26, 26, 30, 0.06)",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
  },
  segmentCell: {
    flex: 1,
  },
  segmentOption: {
    height: 44,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentText: {
    fontSize: 15,
    fontWeight: "600",
  },
  formViewport: {
    width: "100%",
    overflow: "hidden",
  },
  formTrack: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: PAGE_GAP,
  },
  formPage: {
    gap: 16,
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
