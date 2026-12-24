import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewProps, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as Clipboard from "expo-clipboard";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeOut,
  LinearTransition,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { ContentSwap, GlassPill } from "@/shared/components";
import { showDialog } from "@/shared/store/dialogStore";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_INK_ON_PURPLE,
  GLASS_PURPLE,
} from "@/shared/theme/glass";
import {
  getMyCircles,
  type CircleSummaryDto,
} from "@/features/circles/services/circles";
import {
  normalizeCircleIcon,
  type CircleIcon,
} from "@/features/circles/constants/circleIcons";
import {
  buildInviteShareMessage,
  getCircleInvite,
  getOrCreateCircleInvite,
  inviteStatus,
  type CircleInvite,
} from "@/features/circles/services/invites";
import { InviteQrSheet } from "@/features/circles/components/InviteQrSheet";

type CircleMenuProps = ViewProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  circleId: string | null;
  circleName: string | null;
  circleIcon?: CircleIcon | null;
  memberCount?: number;
  onCircleChange: (circleId: string, circleName: string) => void;
  onSettings: () => void;
  onJoinCircle?: () => void;
  onCreateCircle?: () => void;
};

type InviteAction = "qr" | "link" | "code";
type ActionTone = "invite" | "neutral" | "success";

type ActionButtonProps = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  busy?: boolean;
  tone?: ActionTone;
};

type RevealProps = {
  progress: SharedValue<number>;
  range: [number, number];
  reduceMotion: boolean;
  style?: StyleProp<ViewStyle>;
  animateLayout?: boolean;
  children: ReactNode;
};

function formatMemberCount(count: number): string {
  return `${count} ${count === 1 ? "member" : "members"}`;
}

/**
 * Fades/rises one section of the popover in step with the shared open/close
 * progress. Closing plays the same ranges in reverse, so the stack dissolves
 * from the bottom up.
 */
function Reveal({
  progress,
  range,
  reduceMotion,
  style,
  animateLayout = false,
  children,
}: RevealProps) {
  const animatedStyle = useAnimatedStyle(() => {
    const t = interpolate(
      progress.value,
      [range[0], range[1]],
      [0, 1],
      Extrapolation.CLAMP
    );
    if (reduceMotion) return { opacity: t };
    return {
      opacity: t,
      transform: [{ translateY: interpolate(t, [0, 1], [10, 0]) }],
    };
  });

  return (
    <Animated.View
      style={[style, animatedStyle]}
      layout={
        animateLayout && !reduceMotion
          ? LinearTransition.duration(180)
          : undefined
      }
    >
      {children}
    </Animated.View>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  accessibilityLabel,
  disabled = false,
  busy = false,
  tone = "invite",
}: ActionButtonProps) {
  const toneColor =
    tone === "neutral"
      ? "rgba(255, 255, 255, 0.82)"
      : tone === "success"
        ? "#A7F3D0"
        : GLASS_INK_ON_PURPLE;
  const color = disabled ? "rgba(255, 255, 255, 0.45)" : toneColor;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.action,
        pressed && !disabled && styles.actionPressed,
        disabled && !busy && styles.actionDisabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      hitSlop={2}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, busy }}
    >
      <View
        style={[
          styles.actionIcon,
          tone === "neutral" && styles.actionIconNeutral,
          tone === "success" && styles.actionIconSuccess,
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={toneColor} />
        ) : (
          <Ionicons name={icon} size={17} color={color} />
        )}
      </View>
      <Text
        style={[styles.actionLabel, { color }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function CircleMenu({
  open,
  onOpenChange,
  circleId,
  circleName,
  circleIcon,
  memberCount,
  onCircleChange,
  onSettings,
  onJoinCircle,
  onCreateCircle,
  ...props
}: CircleMenuProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(open ? 1 : 0);
  const optionsProgress = useSharedValue(0);
  const [rendered, setRendered] = useState(open);
  const wasOpenRef = useRef(open);
  const [optionsExpanded, setOptionsExpanded] = useState(false);
  const [circles, setCircles] = useState<CircleSummaryDto[]>([]);
  const [circlesLoading, setCirclesLoading] = useState(false);
  const [circlesError, setCirclesError] = useState<string | null>(null);
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [anchorY, setAnchorY] = useState(0);
  const [busyAction, setBusyAction] = useState<InviteAction | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrVisible, setQrVisible] = useState(false);
  const [qrInvite, setQrInvite] = useState<CircleInvite | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchSeqRef = useRef(0);

  // Open/close choreography. The menu stays mounted while the exit timing
  // runs; reopening mid-close simply springs the same shared progress back.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      progress.value = reduceMotion
        ? withTiming(1, { duration: 120, easing: Easing.out(Easing.quad) })
        : withSpring(1, { damping: 20, stiffness: 250, mass: 0.72 });
      return;
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    progress.value = withTiming(
      0,
      { duration: reduceMotion ? 0 : 160, easing: Easing.in(Easing.cubic) },
      (finished) => {
        if (finished) scheduleOnRN(setRendered, false);
      }
    );
  }, [open, progress, reduceMotion]);

  const refreshMenuData = useCallback(
    async (isCancelled?: () => boolean) => {
      const seq = ++fetchSeqRef.current;
      setCirclesError(null);
      setInviteLoading(Boolean(circleId));
      setCirclesLoading(true);

      const [circlesResult, inviteResult] = await Promise.allSettled([
        getMyCircles(),
        circleId ? getCircleInvite(circleId) : Promise.resolve(null),
      ]);
      if (isCancelled?.() || seq !== fetchSeqRef.current) return;

      if (circlesResult.status === "fulfilled") {
        setCircles(circlesResult.value);
        setCirclesError(null);
      } else {
        const message =
          circlesResult.reason instanceof Error && circlesResult.reason.message
            ? circlesResult.reason.message
            : "Couldn't load other circles.";
        setCirclesError(message);
      }
      setInvite(inviteResult.status === "fulfilled" ? inviteResult.value : null);
      setInviteLoading(false);
      setCirclesLoading(false);
    },
    [circleId]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
      setInvite(null);
      await refreshMenuData(() => cancelled);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, circleId, refreshMenuData]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    []
  );

  useEffect(() => {
    if (reduceMotion) {
      optionsProgress.value = optionsExpanded ? 1 : 0;
      return;
    }
    optionsProgress.value = withSpring(optionsExpanded ? 1 : 0, {
      damping: 19,
      stiffness: 260,
      mass: 0.72,
    });
  }, [optionsExpanded, optionsProgress, reduceMotion]);

  const menuWidth = Math.min(312, Math.max(248, windowWidth - 32));
  const otherListMaxHeight = Math.min(160, Math.max(92, windowHeight - 440));

  const activeSummary = useMemo(
    () => circles.find((c) => c.id === circleId) ?? null,
    [circles, circleId]
  );
  const otherCircles = useMemo(
    () => circles.filter((c) => c.id !== circleId),
    [circles, circleId]
  );

  const displayName =
    circleName?.trim() || activeSummary?.name || "Circle";
  const displayIcon = normalizeCircleIcon(circleIcon ?? activeSummary?.icon);
  const displayMemberCount =
    activeSummary?.memberCount ?? memberCount ?? 0;
  const isActiveAdmin = activeSummary?.role === "admin";
  const activeInvite =
    invite &&
    invite.circleId === circleId &&
    inviteStatus(invite) === "active"
      ? invite
      : null;
  const dataLoading = circlesLoading || inviteLoading;
  const inviteDisabled =
    dataLoading ||
    busyAction !== null ||
    (!activeInvite && !isActiveAdmin);

  let inviteNote: string | null = null;
  if (circlesLoading || inviteLoading) {
    inviteNote = "Checking invite…";
  } else if (!activeInvite) {
    inviteNote = isActiveAdmin
      ? "No active invite. Tap an option to create one."
      : "No active invite. Ask a circle admin to create one.";
  }

  const handleSwitch = useCallback(
    (id: string, name: string) => {
      onCircleChange(id, name);
      onOpenChange(false);
    },
    [onCircleChange, onOpenChange]
  );

  const toggleOptions = useCallback(() => {
    setOptionsExpanded((expanded) => !expanded);
  }, []);

  const handleAnchorLayout = useCallback((e: any) => {
    setAnchorY(e.nativeEvent.layout.y + e.nativeEvent.layout.height);
  }, []);

  const showActionError = useCallback((title: string, error: unknown) => {
    showDialog({
      tone: "default",
      icon: "alert-circle-outline",
      title,
      message:
        error instanceof Error && error.message
          ? error.message
          : "Please try again.",
      confirmLabel: "OK",
    });
  }, []);

  const handleInviteAction = useCallback(
    async (action: InviteAction) => {
      if (!circleId || busyAction || dataLoading) return;

      setBusyAction(action);

      let currentInvite = activeInvite;
      if (!currentInvite) {
        if (!isActiveAdmin) {
          setBusyAction(null);
          showActionError(
            "Only circle admins can create invites",
            new Error("Ask a circle admin to create a new invite.")
          );
          return;
        }
        try {
          currentInvite = await getOrCreateCircleInvite(circleId);
          setInvite(currentInvite);
        } catch (error) {
          setBusyAction(null);
          showActionError("Could not create invite", error);
          return;
        }
      }

      try {
        if (action === "qr") {
          setQrInvite(currentInvite);
          setQrVisible(true);
          onOpenChange(false);
        } else if (action === "link") {
          onOpenChange(false);
          await Share.share({
            title: `Join "${displayName}"`,
            message: buildInviteShareMessage(displayName, currentInvite),
          });
        } else {
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
          setCopied(false);
          await Clipboard.setStringAsync(currentInvite.code);
          setCopied(true);
          copyTimerRef.current = setTimeout(() => {
            setCopied(false);
            copyTimerRef.current = null;
          }, 2000);
        }
      } catch (error) {
        showActionError(
          action === "link"
            ? "Could not share invite"
            : action === "code"
              ? "Could not copy code"
              : "Could not show QR code",
          error
        );
      } finally {
        setBusyAction(null);
      }
    },
    [
      activeInvite,
      busyAction,
      circleId,
      dataLoading,
      displayName,
      isActiveAdmin,
      onOpenChange,
      showActionError,
    ]
  );

  const menuAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (reduceMotion) {
      return { opacity: interpolate(p, [0, 1], [0, 1], Extrapolation.CLAMP) };
    }
    return {
      opacity: interpolate(p, [0, 1], [0, 1], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(p, [0, 1], [-8, 0]) },
        { scale: interpolate(p, [0, 1], [0.94, 1]) },
      ],
    };
  });

  const chevronAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        rotate: `${interpolate(
          progress.value,
          [0, 1],
          [0, 180],
          Extrapolation.CLAMP
        )}deg`,
      },
    ],
  }));

  const optionsChevronStyle = useAnimatedStyle(() => ({
    transform: [
      {
        rotate: `${interpolate(
          optionsProgress.value,
          [0, 1],
          [0, 180],
          Extrapolation.CLAMP
        )}deg`,
      },
    ],
  }));

  return (
    <View style={[styles.wrapper, ...(props.style ? [props.style] : [])]}>
      <View onLayout={handleAnchorLayout} style={styles.pillWrap}>
        <GlassPill
          onPress={() => {
            if (!open) {
              // Enter the loading state in the same frame the menu opens so
              // stale circle/invite data from the previous visit never flashes.
              // Mark it rendered here so the exit animation can finish after
              // the parent flips `open` back to false.
              setRendered(true);
              setCopied(false);
              setInvite(null);
              setInviteLoading(Boolean(circleId));
              setCirclesLoading(true);
              setOptionsExpanded(false);
            }
            onOpenChange(!open);
          }}
          disabled={!circleId}
          style={styles.pill}
          accessibilityRole="button"
          accessibilityLabel={`${circleName || "No Circle"}, ${formatMemberCount(
            memberCount ?? 0
          )}. Open circle menu`}
          accessibilityState={{ expanded: open, disabled: !circleId }}
        >
          <Ionicons
            name={normalizeCircleIcon(circleIcon)}
            size={16}
            color={GLASS_PURPLE}
            style={styles.pillIcon}
          />
          <Text
            style={styles.pillText}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {circleName || "No Circle"}
          </Text>
          {memberCount != null ? (
            <Text style={styles.pillSub}>
              {formatMemberCount(memberCount)}
            </Text>
          ) : (
            <Text style={styles.pillSub}>
              {circleId ? circleId.slice(0, 8) : ","}
            </Text>
          )}
          <Animated.View style={[styles.chevronWrap, chevronAnimatedStyle]}>
            <Ionicons name="chevron-down" size={16} color={GLASS_INK_MUTED} />
          </Animated.View>
        </GlassPill>
      </View>

      {(open || rendered) && (
        <Animated.View
          pointerEvents={open ? "auto" : "none"}
          style={[
            styles.menu,
            { top: anchorY, width: menuWidth },
            menuAnimatedStyle,
          ]}
        >
          <View style={styles.menuSurface}>
            <Reveal
              progress={progress}
              range={[0, 0.55]}
              reduceMotion={reduceMotion}
              style={styles.shortcuts}
            >
              {onCreateCircle && (
                <Pressable
                  style={({ pressed }) => [
                    styles.shortcut,
                    pressed && styles.shortcutPressed,
                  ]}
                  onPress={() => {
                    onOpenChange(false);
                    onCreateCircle();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Create a circle"
                >
                  <View style={styles.shortcutIcon}>
                    <Ionicons
                      name="add-circle-outline"
                      size={17}
                      color={GLASS_PURPLE}
                    />
                  </View>
                  <Text
                    style={styles.shortcutText}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    Create a Circle
                  </Text>
                </Pressable>
              )}
              {onJoinCircle && (
                <Pressable
                  style={({ pressed }) => [
                    styles.shortcut,
                    pressed && styles.shortcutPressed,
                  ]}
                  onPress={() => {
                    onOpenChange(false);
                    onJoinCircle();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Join a circle"
                >
                  <View style={styles.shortcutIcon}>
                    <Ionicons
                      name="person-add-outline"
                      size={17}
                      color={GLASS_PURPLE}
                    />
                  </View>
                  <Text
                    style={styles.shortcutText}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    Join a Circle
                  </Text>
                </Pressable>
              )}
            </Reveal>

            <View style={styles.menuDivider} />

            <Reveal
              progress={progress}
              range={[0.12, 0.72]}
              reduceMotion={reduceMotion}
              style={styles.circleCard}
              animateLayout
            >
              <Pressable
                style={({ pressed }) => [
                  styles.cardHeader,
                  pressed && styles.cardHeaderPressed,
                ]}
                onPress={toggleOptions}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={`${
                  optionsExpanded ? "Collapse" : "Expand"
                } circle options for ${displayName}`}
                accessibilityState={{ expanded: optionsExpanded }}
              >
                <View style={styles.cardIconBadge}>
                  <Ionicons
                    name={displayIcon}
                    size={18}
                    color={GLASS_INK_ON_PURPLE}
                  />
                </View>
                <View style={styles.cardIdentity}>
                  <Text
                    style={styles.cardName}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    {displayName}
                  </Text>
                  <Text
                    style={styles.cardMeta}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    {formatMemberCount(displayMemberCount)}
                    {activeInvite ? (
                      <>
                        {" · "}
                        <Text style={styles.cardCode}>{activeInvite.code}</Text>
                      </>
                    ) : null}
                  </Text>
                </View>
                <Animated.View
                  style={[styles.optionsChevron, optionsChevronStyle]}
                >
                  <Ionicons
                    name="chevron-down"
                    size={17}
                    color={GLASS_INK_ON_PURPLE}
                  />
                </Animated.View>
              </Pressable>

              {optionsExpanded && (
                <Animated.View
                  entering={reduceMotion ? undefined : FadeIn.duration(180)}
                  exiting={reduceMotion ? undefined : FadeOut.duration(120)}
                >
                  {inviteNote ? (
                    <ContentSwap
                      stateKey={inviteNote}
                      animateHeight={false}
                      rise={0}
                    >
                      <Text
                        style={styles.cardNote}
                        maxFontSizeMultiplier={1.2}
                        accessibilityLiveRegion="polite"
                      >
                        {inviteNote}
                      </Text>
                    </ContentSwap>
                  ) : null}

                  <View style={styles.actionRow}>
                    <ActionButton
                      icon="qr-code-outline"
                      label="QR code"
                      tone="invite"
                      busy={busyAction === "qr"}
                      disabled={inviteDisabled}
                      onPress={() => void handleInviteAction("qr")}
                      accessibilityLabel={`Show QR code for ${displayName}`}
                    />
                    <ActionButton
                      icon="share-social-outline"
                      label="Share link"
                      tone="invite"
                      busy={busyAction === "link"}
                      disabled={inviteDisabled}
                      onPress={() => void handleInviteAction("link")}
                      accessibilityLabel={`Share invite link for ${displayName}`}
                    />
                    <ActionButton
                      icon={copied ? "checkmark" : "copy-outline"}
                      label={copied ? "Copied" : "Copy code"}
                      tone={copied ? "success" : "invite"}
                      busy={busyAction === "code"}
                      disabled={inviteDisabled}
                      onPress={() => void handleInviteAction("code")}
                      accessibilityLabel={
                        copied
                          ? "Invite code copied"
                          : activeInvite
                            ? `Copy invite code ${activeInvite.code}`
                            : "Copy invite code"
                      }
                    />
                    <View style={styles.actionVerticalDivider} />
                    <ActionButton
                      icon="settings-outline"
                      label="Settings"
                      tone="neutral"
                      onPress={() => {
                        onOpenChange(false);
                        onSettings();
                      }}
                      accessibilityLabel={`Circle settings for ${displayName}`}
                    />
                  </View>
                </Animated.View>
              )}
            </Reveal>

            <Reveal
              progress={progress}
              range={[0.32, 0.95]}
              reduceMotion={reduceMotion}
            >
              {otherCircles.length > 0 ? (
                <View style={styles.otherContent}>
                  <Text style={styles.otherHeading}>Switch circle</Text>
                  <ScrollView
                    style={{ maxHeight: otherListMaxHeight }}
                    contentContainerStyle={styles.otherListContent}
                    showsVerticalScrollIndicator={false}
                    nestedScrollEnabled
                  >
                    {otherCircles.map((c) => (
                      <Pressable
                        key={c.id}
                        style={({ pressed }) => [
                          styles.otherRow,
                          pressed && styles.otherRowPressed,
                        ]}
                        onPress={() => handleSwitch(c.id, c.name)}
                        accessibilityRole="button"
                        accessibilityLabel={`Switch to ${c.name}, ${formatMemberCount(
                          c.memberCount
                        )}`}
                      >
                        <View style={styles.otherIcon}>
                          <Ionicons
                            name={normalizeCircleIcon(c.icon)}
                            size={15}
                            color={GLASS_PURPLE}
                          />
                        </View>
                        <Text
                          style={styles.otherName}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {c.name}
                        </Text>
                        <Text
                          style={styles.otherMeta}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {formatMemberCount(c.memberCount)}
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={14}
                          color={GLASS_INK_MUTED}
                        />
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              ) : circlesLoading ? (
                <View style={styles.otherStatusRow}>
                  <ActivityIndicator size="small" color={GLASS_PURPLE} />
                  <Text style={styles.otherStatusText}>Loading circles…</Text>
                </View>
              ) : circlesError ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.otherStatusRow,
                    pressed && styles.otherRowPressed,
                  ]}
                  onPress={() => void refreshMenuData()}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading other circles"
                >
                  <Ionicons
                    name="refresh-outline"
                    size={15}
                    color={GLASS_PURPLE}
                  />
                  <Text style={styles.otherErrorText}>
                    Couldn&apos;t load other circles. Tap to retry.
                  </Text>
                </Pressable>
              ) : null}
            </Reveal>
          </View>
        </Animated.View>
      )}

      <InviteQrSheet
        visible={qrVisible}
        circleName={displayName}
        invite={qrInvite}
        onClose={() => setQrVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "relative",
    zIndex: 20,
    flexShrink: 1,
    minWidth: 0,
  },
  pillWrap: {
    // measure anchor for dropdown placement
    minWidth: 0,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
  },
  pillIcon: {
    marginRight: 6,
  },
  pillText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_PURPLE,
    flexShrink: 1,
  },
  pillSub: {
    fontSize: 11,
    color: "#9CA3AF",
    marginLeft: 6,
    flexShrink: 0,
  },
  chevronWrap: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  menu: {
    position: "absolute",
    left: 0,
    marginTop: 8,
    borderRadius: 24,
    backgroundColor: "#FCFAFF",
    transformOrigin: "top left",
    shadowColor: "#240047",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.16,
    shadowRadius: 24,
    elevation: 18,
  },
  menuSurface: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(36, 0, 71, 0.08)",
    backgroundColor: "#FCFAFF",
    overflow: "hidden",
    paddingVertical: 6,
  },
  shortcuts: {
    paddingHorizontal: 6,
    paddingTop: 2,
  },
  shortcut: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
  },
  shortcutPressed: {
    backgroundColor: "#F2EDFF",
  },
  shortcutIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: "#ECE4FF",
    alignItems: "center",
    justifyContent: "center",
  },
  shortcutText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
  },
  menuDivider: {
    height: 1,
    backgroundColor: "#ECE8F3",
    marginHorizontal: 12,
    marginVertical: 5,
  },
  circleCard: {
    marginHorizontal: 8,
    borderRadius: 18,
    backgroundColor: GLASS_PURPLE,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 8,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 40,
  },
  cardHeaderPressed: {
    opacity: 0.72,
  },
  optionsChevron: {
    width: 28,
    height: 28,
    borderRadius: 10,
    backgroundColor: "rgba(255, 255, 255, 0.20)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  cardIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.20)",
    alignItems: "center",
    justifyContent: "center",
  },
  cardIdentity: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cardName: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK_ON_PURPLE,
  },
  cardMeta: {
    fontSize: 11,
    color: "rgba(255, 255, 255, 0.82)",
  },
  cardCode: {
    fontFamily: "monospace",
    fontWeight: "700",
    color: GLASS_INK_ON_PURPLE,
    letterSpacing: 0.6,
  },
  cardNote: {
    fontSize: 11,
    lineHeight: 15,
    color: "rgba(255, 255, 255, 0.86)",
    marginTop: 8,
    marginHorizontal: 2,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 10,
  },
  action: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 5,
    paddingTop: 4,
    paddingBottom: 4,
    paddingHorizontal: 1,
    borderRadius: 12,
  },
  actionPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.95 }],
  },
  actionIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    backgroundColor: "rgba(255, 255, 255, 0.20)",
    alignItems: "center",
    justifyContent: "center",
  },
  actionIconNeutral: {
    backgroundColor: "rgba(255, 255, 255, 0.12)",
  },
  actionIconSuccess: {
    backgroundColor: "rgba(167, 243, 208, 0.22)",
  },
  actionLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    textAlign: "center",
    includeFontPadding: false,
  },
  actionDisabled: {
    opacity: 0.48,
  },
  actionVerticalDivider: {
    width: 1,
    height: 40,
    marginTop: 6,
    marginHorizontal: 1,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
  },
  otherSection: {
    marginTop: 6,
    paddingBottom: 2,
  },
  otherContent: {
    paddingTop: 6,
    paddingBottom: 2,
  },
  otherHeading: {
    fontSize: 11,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    letterSpacing: 0.3,
    paddingHorizontal: 16,
    marginBottom: 2,
  },
  otherListContent: {
    paddingBottom: 2,
  },
  otherRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minHeight: 44,
    marginHorizontal: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 13,
  },
  otherRowPressed: {
    backgroundColor: "#F2EDFF",
  },
  otherIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: "#EDE9F5",
    alignItems: "center",
    justifyContent: "center",
  },
  otherName: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: "600",
    color: GLASS_INK,
  },
  otherMeta: {
    fontSize: 10.5,
    color: GLASS_INK_MUTED,
    flexShrink: 0,
  },
  otherStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    marginHorizontal: 6,
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 13,
  },
  otherStatusText: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
  },
  otherErrorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
});
