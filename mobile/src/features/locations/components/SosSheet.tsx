import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { sendSOS } from "@/features/locations/services/locations";
import { getEmergencyContacts } from "@/features/settings/services/emergencyContacts";
import { getCircleSosMutedMembers } from "@/features/settings/services/notifications";
import { formatSosMutedNotice } from "@/features/settings/services/sosMutePolicy";
import type { EmergencyContactDto } from "@/features/settings/types";
import { getCircleId } from "@/lib/db";
import { getCurrentUserId } from "@/lib/supabase";
import {
  Collapsible,
  ContentSwap,
  GlassButton,
} from "@/shared/components";
import { GLASS_GREEN, GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";

export type SosRecipient = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
};

type SosSheetProps = {
  onClose: () => void;
  lat: number;
  lng: number;
  /** Other circle members who will be alerted (used for avatars + count copy). */
  recipients?: SosRecipient[];
  /** Fallback count if `recipients` is omitted. */
  memberCount?: number;
  /** Currently active SOS owned by this user, if any. */
  activeSosId?: string | null;
  /** Called after a new SOS event is created. */
  onSent?: (eventId: string) => void;
  /** Cancels the active SOS for the whole circle. */
  onCancelSos?: (eventId: string) => Promise<void>;
  /** Notifies the host GlassSheet when backdrop/swipe dismissal should be locked. */
  onDismissLockChange?: (locked: boolean) => void;
};

type SosStage =
  | "confirm"
  | "countdown"
  | "sending"
  | "success"
  | "error"
  | "cancelled";

const COUNTDOWN_SECONDS = 5;
const HOLD_MS = 1400;
const TAP_THRESHOLD_MS = 350;
const CANCEL_SLIDE_THRESHOLD = 0.58;
const CANCEL_FLICK_VELOCITY = -650;
const CANCEL_FLICK_MIN_PROGRESS = 0.25;

const TRACK_HEIGHT = 60;
const TRACK_PADDING = 5;
const THUMB_SIZE = TRACK_HEIGHT - TRACK_PADDING * 2;

const SOS_RED = "#DC2626";
const SOS_RED_DARK = "#991B1B";
const SOS_HALO = "#FCD5D5";
const SOS_RED_SOFT = "#FEE2E2";
const SOS_RED_SOFT_BORDER = "#FCA5A5";
const SOS_SLIDE_BG = "#FFF1F2";
const SOS_SLIDE_FILL = "#FECDD3";
const SOS_SLIDE_BORDER = "#F8B4BD";
const SOS_SLIDE_TEXT = "#9F1239";
const SOS_INK = "#1F1B2D";
const SOS_CLOSE_BG = "#F4F3F7";
const SOS_CARD_BG = "#F6F4FA";

function formatRecipientCopy(count: number): string {
  if (count <= 0) return "Add someone to your circle to send an SOS";
  return count === 1
    ? "Your SOS will be sent to 1 person"
    : `Your SOS will be sent to ${count} people`;
}

function RedMemberAvatar({ uri, name }: { uri?: string | null; name: string }) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const trimmed = uri?.trim() || null;
  const showImage = Boolean(trimmed && failedUri !== trimmed);
  const initial = (name.trim() || "?").charAt(0).toUpperCase();

  return (
    <View style={styles.avatarCircle}>
      {showImage && trimmed ? (
        <Image
          source={{ uri: trimmed }}
          style={styles.avatarImage}
          onError={() => setFailedUri(trimmed)}
        />
      ) : (
        <Text style={styles.avatarInitial} allowFontScaling={false}>
          {initial}
        </Text>
      )}
    </View>
  );
}

function RecipientAvatars({
  recipients,
  count,
}: {
  recipients: SosRecipient[];
  count: number;
}) {
  const shown = recipients.slice(0, 4);
  const overflow = Math.max(0, count - shown.length);

  if (shown.length === 0) {
    return (
      <View style={styles.avatarFallback}>
        <Ionicons name="people" size={17} color="#FFFFFF" />
      </View>
    );
  }

  return (
    <View style={styles.avatarStack}>
      {shown.map((person, index) => (
        <View
          key={person.userId}
          style={[
            styles.avatarItem,
            index > 0 && styles.avatarOverlap,
            { zIndex: shown.length - index },
          ]}
        >
          <RedMemberAvatar uri={person.avatarUrl} name={person.displayName} />
        </View>
      ))}
      {overflow > 0 && (
        <View style={[styles.avatarItem, styles.avatarOverlap, styles.avatarOverflow]}>
          <Text style={styles.avatarOverflowText} allowFontScaling={false}>
            +{overflow}
          </Text>
        </View>
      )}
    </View>
  );
}

type SlideToCancelProps = {
  onComplete: () => void;
  reduceMotion: boolean;
  resetToken: number;
  label?: string;
  busy?: boolean;
};

function SlideToCancelBar({
  onComplete,
  reduceMotion,
  resetToken,
  label = "Slide to cancel SOS",
  busy = false,
}: SlideToCancelProps) {
  const maxSlideSV = useSharedValue(0);
  const translateX = useSharedValue(0);
  const thumbScale = useSharedValue(1);
  const nudgeX = useSharedValue(0);
  const draggingSV = useSharedValue(false);
  const completedSV = useSharedValue(false);
  const busySV = useSharedValue(busy);

  useEffect(() => {
    busySV.set(busy);
    if (!busy && !completedSV.value) {
      thumbScale.set(1);
    }
  }, [busy, busySV, completedSV, thumbScale]);

  useEffect(() => {
    completedSV.set(false);
    draggingSV.set(false);
    thumbScale.set(
      reduceMotion ? 1 : withSpring(1, { damping: 22, stiffness: 280 })
    );
    translateX.set(
      reduceMotion
        ? 0
        : withSpring(0, { damping: 22, stiffness: 280, mass: 0.9 })
    );
  }, [resetToken, completedSV, draggingSV, reduceMotion, thumbScale, translateX]);

  // Subtle idle nudge on the thumb arrow so the swipe direction reads instantly.
  useEffect(() => {
    if (busy || reduceMotion) {
      cancelAnimation(nudgeX);
      nudgeX.set(0);
      return;
    }
    nudgeX.set(
      withRepeat(
        withSequence(
          withTiming(-4, { duration: 650, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 650, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 900 })
        ),
        -1,
        false
      )
    );
    return () => {
      cancelAnimation(nudgeX);
    };
  }, [busy, nudgeX, reduceMotion]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      maxSlideSV.set(Math.max(0, width - TRACK_PADDING * 2 - THUMB_SIZE));
    },
    [maxSlideSV]
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!busy)
        .activeOffsetX([-6, 6])
        .failOffsetY([-22, 22])
        .onBegin(() => {
          if (busySV.value || completedSV.value) return;
          draggingSV.set(true);
          thumbScale.set(
            reduceMotion ? 1 : withSpring(1.06, { damping: 20, stiffness: 320 })
          );
        })
        .onUpdate((event) => {
          if (busySV.value || completedSV.value || maxSlideSV.value <= 0) return;
          const clamped = Math.max(
            -maxSlideSV.value,
            Math.min(0, event.translationX)
          );
          translateX.set(clamped);
        })
        .onEnd((event) => {
          if (busySV.value || completedSV.value || maxSlideSV.value <= 0) return;
          const progress = -translateX.value / maxSlideSV.value;
          const flicked =
            event.velocityX < CANCEL_FLICK_VELOCITY &&
            progress >= CANCEL_FLICK_MIN_PROGRESS;

          if (progress >= CANCEL_SLIDE_THRESHOLD || flicked) {
            completedSV.set(true);
            thumbScale.set(1);
            translateX.set(
              reduceMotion
                ? -maxSlideSV.value
                : withTiming(
                    -maxSlideSV.value,
                    { duration: 140, easing: Easing.out(Easing.cubic) },
                    (finished) => {
                      if (finished) {
                        scheduleOnRN(onComplete);
                      }
                    }
                  )
            );
            if (reduceMotion) {
              scheduleOnRN(onComplete);
            }
          } else {
            translateX.set(
              reduceMotion
                ? 0
                : withSpring(0, { damping: 22, stiffness: 280, mass: 0.9 })
            );
          }
        })
        .onFinalize(() => {
          draggingSV.set(false);
          thumbScale.set(
            reduceMotion ? 1 : withSpring(1, { damping: 20, stiffness: 300 })
          );
        }),
    [busy, busySV, completedSV, draggingSV, maxSlideSV, onComplete, reduceMotion, thumbScale, translateX]
  );

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { scale: thumbScale.value },
    ],
  }));

  const arrowStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: draggingSV.value || completedSV.value ? 0 : nudgeX.value,
      },
    ],
  }));

  const labelStyle = useAnimatedStyle(() => {
    const max = maxSlideSV.value > 0 ? maxSlideSV.value : 1;
    const progress = Math.min(1, Math.max(0, -translateX.value / max));
    if (busySV.value) {
      return { opacity: 1, transform: [{ translateX: 0 }] };
    }
    return {
      opacity: interpolate(progress, [0, 0.45], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(progress, [0, 0.6], [0, -10], Extrapolation.CLAMP) },
      ],
    };
  });

  const fillStyle = useAnimatedStyle(() => {
    const dist = Math.max(0, -translateX.value);
    return {
      width: THUMB_SIZE + dist,
      opacity: interpolate(dist, [0, 6, 36], [0, 0.75, 1], Extrapolation.CLAMP),
    };
  });

  return (
    <GestureDetector gesture={panGesture}>
      <View
        style={styles.slideTrack}
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityState={{ busy }}
        accessibilityActions={[{ name: "activate", label: "Cancel SOS" }]}
        onAccessibilityAction={(e) => {
          if (!busy && e.nativeEvent.actionName === "activate") {
            onComplete();
          }
        }}
      >
        <Animated.View style={[styles.slideFill, fillStyle]} pointerEvents="none" />
        <Animated.View
          style={[styles.slideLabelWrap, busy && styles.slideLabelBusy, labelStyle]}
          pointerEvents="none"
        >
          {!busy && (
            <Ionicons
              name="chevron-back"
              size={15}
              color="rgba(159, 18, 57, 0.55)"
            />
          )}
          <Text style={styles.slideLabel} numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
        <Animated.View style={[styles.slideThumb, thumbStyle]}>
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Animated.View style={arrowStyle}>
              <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
            </Animated.View>
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export function SosSheet({
  onClose,
  lat,
  lng,
  recipients = [],
  memberCount = 0,
  activeSosId = null,
  onSent,
  onCancelSos,
  onDismissLockChange,
}: SosSheetProps) {
  const [stage, setStage] = useState<SosStage>("confirm");
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [isHolding, setIsHolding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentEventId, setSentEventId] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [slideResetToken, setSlideResetToken] = useState(0);
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContactDto[]>([]);
  const [mutedNotice, setMutedNotice] = useState<string | null>(null);

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressStartRef = useRef<number>(0);
  const holdCompletedRef = useRef(false);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownEndRef = useRef<number>(0);
  const lastSecondRef = useRef<number>(COUNTDOWN_SECONDS);
  const sendingRef = useRef(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const haloPulse = useSharedValue(1);
  const holdProgress = useSharedValue(0);
  const tickScale = useSharedValue(1);

  const activeId = sentEventId ?? activeSosId ?? null;
  const recipientCount = Math.max(recipients.length, memberCount);
  const showActiveCard =
    Boolean(activeId) && stage !== "sending" && stage !== "cancelled";
  const dismissLocked = stage === "countdown" || stage === "sending";

  const clearHoldTimers = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdHintTimerRef.current) {
      clearTimeout(holdHintTimerRef.current);
      holdHintTimerRef.current = null;
    }
    setIsHolding(false);
  }, []);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const clearNoticeTimer = useCallback(() => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mountedRef.current) setReduceMotion(Boolean(val));
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (val) => {
      setReduceMotion(Boolean(val));
    });
    return () => {
      mountedRef.current = false;
      sub.remove();
      clearHoldTimers();
      clearCountdownTimer();
      clearNoticeTimer();
      onDismissLockChange?.(false);
    };
  }, [clearCountdownTimer, clearHoldTimers, clearNoticeTimer, onDismissLockChange]);

  useEffect(() => {
    onDismissLockChange?.(dismissLocked);
  }, [dismissLocked, onDismissLockChange]);

  // Subtle breathing red halo on the trigger button. While holding, it
  // settles to its base size so the expanding disc meets it exactly.
  useEffect(() => {
    if (stage !== "confirm" || showActiveCard || reduceMotion) {
      cancelAnimation(haloPulse);
      haloPulse.set(1);
      return;
    }
    if (isHolding) {
      haloPulse.set(
        withTiming(1, { duration: 180, easing: Easing.out(Easing.quad) })
      );
      return () => {
        cancelAnimation(haloPulse);
      };
    }
    haloPulse.set(
      withRepeat(
        withSequence(
          withTiming(1.07, { duration: 1250, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: 1250, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        false
      )
    );
    return () => {
      cancelAnimation(haloPulse);
    };
  }, [haloPulse, isHolding, reduceMotion, showActiveCard, stage]);

  // Best-effort load saved emergency contacts for both pre-SOS quick call and active SOS.
  useEffect(() => {
    if (!showActiveCard && stage !== "confirm") return;
    let cancelled = false;
    getEmergencyContacts()
      .then((list) => {
        if (!cancelled) setEmergencyContacts(list);
      })
      .catch(() => {
        // Non-blocking: SOS alert works even if emergency contacts are unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [showActiveCard, stage]);

  // Best-effort check if any circle members currently have their SOS alarm muted.
  useEffect(() => {
    if (!showActiveCard && stage !== "confirm") return;
    let cancelled = false;
    void (async () => {
      try {
        const cid = await getCircleId();
        if (!cid || cancelled) return;
        const muted = await getCircleSosMutedMembers(cid);
        if (cancelled) return;
        const enriched = muted.map((m) => ({
          userId: m.userId,
          name:
            recipients.find((r) => r.userId === m.userId)?.displayName ||
            "A member",
          mutedUntil: m.mutedUntil,
        }));
        setMutedNotice(formatSosMutedNotice(enriched));
      } catch {
        if (!cancelled) setMutedNotice(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recipients, showActiveCard, stage]);

  const handleSend = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    clearHoldTimers();
    clearCountdownTimer();
    clearNoticeTimer();
    setCancelNotice(null);

    try {
      const userId = await getCurrentUserId();
      const circleId = await getCircleId();
      if (!userId || !circleId) {
        if (mountedRef.current) {
          setStage("error");
          setError("You're not in a circle yet.");
        }
        return;
      }
      if (mountedRef.current) {
        setStage("sending");
        setError(null);
        setCancelError(null);
      }
      const result = await sendSOS(circleId, lat, lng);
      if (!mountedRef.current) return;
      setSentEventId(result.eventId);
      setSlideResetToken((n) => n + 1);
      onSent?.(result.eventId);
      setStage("success");
    } catch (e: unknown) {
      if (!mountedRef.current) return;
      setStage("error");
      setError(e instanceof Error ? e.message : "SOS failed to send.");
    } finally {
      sendingRef.current = false;
    }
  }, [clearCountdownTimer, clearHoldTimers, clearNoticeTimer, lat, lng, onSent]);

  const startCountdown = useCallback(() => {
    clearHoldTimers();
    clearCountdownTimer();
    clearNoticeTimer();
    setCancelNotice(null);
    setError(null);
    setSecondsLeft(COUNTDOWN_SECONDS);
    lastSecondRef.current = COUNTDOWN_SECONDS;
    countdownEndRef.current = Date.now() + COUNTDOWN_SECONDS * 1000;
    setSlideResetToken((n) => n + 1);
    setStage("countdown");
    Vibration.vibrate(25);
  }, [clearCountdownTimer, clearHoldTimers, clearNoticeTimer]);

  const handleCancelCountdown = useCallback(() => {
    clearCountdownTimer();
    Vibration.vibrate(30);
    setStage("confirm");
    setSecondsLeft(COUNTDOWN_SECONDS);
    setCancelNotice("Alert cancelled. Nothing was sent.");
    clearNoticeTimer();
    noticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCancelNotice(null);
    }, 3200);
  }, [clearCountdownTimer, clearNoticeTimer]);

  // Android hardware back cancels the countdown cleanly instead of closing the sheet
  // with a timer still running. Registered while locked so it fires before GlassSheet's handler.
  useEffect(() => {
    if (!dismissLocked) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (stage === "countdown") {
        handleCancelCountdown();
      }
      return true;
    });
    return () => sub.remove();
  }, [dismissLocked, handleCancelCountdown, stage]);

  useEffect(() => {
    if (stage !== "countdown") {
      clearCountdownTimer();
      return;
    }

    const tick = () => {
      const remainingMs = countdownEndRef.current - Date.now();
      const next = Math.max(0, Math.ceil(remainingMs / 1000));
      if (next <= 0) {
        clearCountdownTimer();
        setSecondsLeft(0);
        void handleSend();
        return;
      }
      if (next !== lastSecondRef.current) {
        lastSecondRef.current = next;
        setSecondsLeft(next);
        Vibration.vibrate(15);
        if (!reduceMotion) {
          tickScale.set(1.12);
          tickScale.set(
            withTiming(1, {
              duration: 240,
              easing: Easing.out(Easing.cubic),
            })
          );
        }
      }
    };

    countdownTimerRef.current = setInterval(tick, 120);
    return () => {
      clearCountdownTimer();
    };
  }, [clearCountdownTimer, handleSend, reduceMotion, stage, tickScale]);

  const handlePressIn = useCallback(() => {
    if (stage !== "confirm" || showActiveCard || sendingRef.current) return;
    pressStartRef.current = Date.now();
    holdCompletedRef.current = false;
    clearHoldTimers();

    holdProgress.set(
      withTiming(1, {
        duration: HOLD_MS,
        easing: Easing.linear,
      })
    );

    holdHintTimerRef.current = setTimeout(() => {
      if (mountedRef.current && !holdCompletedRef.current) {
        setIsHolding(true);
      }
    }, 240);

    holdTimerRef.current = setTimeout(() => {
      holdCompletedRef.current = true;
      clearHoldTimers();
      cancelAnimation(holdProgress);
      holdProgress.set(0);
      Vibration.vibrate([0, 45, 40, 45]);
      void handleSend();
    }, HOLD_MS);
  }, [clearHoldTimers, handleSend, holdProgress, showActiveCard, stage]);

  const handlePressOut = useCallback(() => {
    if (holdCompletedRef.current) return;
    const elapsed = Date.now() - pressStartRef.current;
    clearHoldTimers();
    cancelAnimation(holdProgress);
    holdProgress.set(
      reduceMotion
        ? 0
        : withTiming(0, { duration: 180, easing: Easing.out(Easing.quad) })
    );
    if (stage === "confirm" && !showActiveCard && elapsed > 0 && elapsed < TAP_THRESHOLD_MS) {
      startCountdown();
    }
  }, [clearHoldTimers, holdProgress, reduceMotion, showActiveCard, stage, startCountdown]);

  const handleCloseButton = useCallback(() => {
    if (stage === "countdown") {
      handleCancelCountdown();
      return;
    }
    if (stage === "sending") return;
    onClose();
  }, [handleCancelCountdown, onClose, stage]);

  const handleCancelSos = useCallback(async () => {
    if (!activeId || cancelBusy) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      if (onCancelSos) {
        await onCancelSos(activeId);
      }
      if (!mountedRef.current) return;
      setSentEventId(null);
      setStage("cancelled");
    } catch (e: unknown) {
      if (!mountedRef.current) return;
      setCancelError(
        e instanceof Error ? e.message : "Could not cancel SOS. Please try again."
      );
      setSlideResetToken((n) => n + 1);
    } finally {
      if (mountedRef.current) setCancelBusy(false);
    }
  }, [activeId, cancelBusy, onCancelSos]);

  const handleSlideCancelActive = useCallback(() => {
    void handleCancelSos();
  }, [handleCancelSos]);

  const handleCallContact = useCallback((phone: string) => {
    const cleaned = phone.replace(/[^0-9+*#]/g, "");
    if (!cleaned) return;
    Linking.openURL(`tel:${cleaned}`).catch(() => undefined);
  }, []);

  const haloStyle = useAnimatedStyle(() => ({
    transform: [{ scale: haloPulse.value }],
  }));

  // The inner red face itself grows 154→194px to meet the halo as holdProgress goes 0→1.
  const innerExpandStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: interpolate(
          holdProgress.value,
          [0, 1],
          [1, 194 / 154],
          Extrapolation.CLAMP
        ),
      },
    ],
  }));

  const countdownDigitStyle = useAnimatedStyle(() => ({
    transform: [{ scale: tickScale.value }],
  }));

  const recipientsText =
    recipientCount > 0
      ? `${recipientCount} ${recipientCount === 1 ? "person" : "people"}`
      : "your circle";
  const bodyKey = showActiveCard
    ? stage === "success"
      ? "success"
      : "active"
    : stage;

  return (
    <View style={styles.sheet}>
      {/* SafeCordon drag handle */}
      <View style={styles.handleArea}>
        <View style={styles.handle} />
      </View>

      {/* Header matching MemberSheet style */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.headerBadge}>
            <Ionicons name="alert-circle" size={20} color={SOS_RED} />
          </View>
          <Text style={styles.headerTitle}>SOS</Text>
        </View>
        {stage !== "sending" && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              stage === "countdown" ? "Cancel SOS countdown" : "Close SOS"
            }
            hitSlop={6}
            onPress={handleCloseButton}
            style={({ pressed }) => [
              styles.closeButton,
              pressed && styles.closeButtonPressed,
            ]}
          >
            <Ionicons name="close" size={20} color={SOS_INK} />
          </Pressable>
        )}
      </View>

      <ContentSwap stateKey={bodyKey} animateHeight={false}>
      {/* Trigger: tap starts the 5s countdown; press-and-hold sends immediately */}
      {stage === "confirm" && !showActiveCard && (
        <View style={styles.body}>
          <View style={styles.triggerArea}>
            <Animated.View style={[styles.triggerHalo, haloStyle]} pointerEvents="none" />
            <Animated.View
              style={[styles.triggerInner, innerExpandStyle]}
              pointerEvents="none"
            />
            <Pressable
              style={styles.triggerCircle}
              onPressIn={handlePressIn}
              onPressOut={handlePressOut}
              accessibilityRole="button"
              accessibilityLabel="Tap for 5-second countdown, or press and hold to send SOS immediately"
            />
            <View
              style={styles.triggerLabel}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={styles.triggerTitle} allowFontScaling={false}>
                Tap to{"\n"}send SOS
              </Text>
              <Text style={styles.triggerSub} allowFontScaling={false}>
                {isHolding ? "Keep holding to send..." : "(or press and hold)"}
              </Text>
            </View>
          </View>

          {cancelNotice && (
            <View style={styles.noticePill}>
              <Ionicons name="checkmark-circle" size={16} color={GLASS_GREEN} />
              <Text style={styles.noticeText}>{cancelNotice}</Text>
            </View>
          )}

          <View style={styles.recipientsFooter}>
            <RecipientAvatars recipients={recipients} count={recipientCount} />
            <Text style={styles.recipientsCaption}>
              {formatRecipientCopy(recipientCount)}
            </Text>
            <Collapsible open={!!mutedNotice}>
              {mutedNotice ? (
                <View style={styles.mutedNoticePill}>
                  <Ionicons name="volume-mute" size={13} color="#B45309" />
                  <Text style={styles.mutedNoticeText} numberOfLines={2}>
                    {mutedNotice}
                  </Text>
                </View>
              ) : null}
            </Collapsible>
          </View>

          {emergencyContacts.length > 0 && (
            <View style={styles.preSosContactsWrap}>
              <Text style={styles.preSosContactsLabel}>Quick call</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.preSosContactsRow}
              >
                {emergencyContacts.map((contact) => {
                  const shortName = contact.name.trim().split(/\s+/)[0] || contact.name;
                  return (
                    <TouchableOpacity
                      key={contact.id}
                      style={styles.preSosContactChip}
                      activeOpacity={0.75}
                      onPress={() => handleCallContact(contact.phone)}
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${contact.name}`}
                    >
                      <View style={styles.preSosCallIcon}>
                        <Ionicons name="call" size={12} color="#FFFFFF" />
                      </View>
                      <Text style={styles.preSosContactText} numberOfLines={1}>
                        {shortName}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {/* 5-second countdown + Slide to cancel SOS */}
      {stage === "countdown" && (
        <View style={styles.body}>
          <Text style={styles.countdownSubtitle}>
            After {COUNTDOWN_SECONDS} seconds, your SOS and location will be sent
            to your Circle.
          </Text>

          <View style={styles.countdownCenter}>
            <View style={styles.countdownSquircle}>
              <Animated.Text
                style={[styles.countdownDigit, countdownDigitStyle]}
                allowFontScaling={false}
                accessibilityLabel={`${secondsLeft} seconds remaining`}
              >
                {secondsLeft}
              </Animated.Text>
            </View>
          </View>

          <SlideToCancelBar
            onComplete={handleCancelCountdown}
            reduceMotion={reduceMotion}
            resetToken={slideResetToken}
          />
        </View>
      )}

      {/* Sending */}
      {stage === "sending" && (
        <View style={styles.stateBody}>
          <View style={styles.sendingBadge}>
            <ActivityIndicator size="large" color="#FFFFFF" />
          </View>
          <Text style={styles.stateTitle}>Alerting your circle</Text>
          <Text style={styles.stateSub}>
            Sending your live location to {recipientsText} right now.
          </Text>
        </View>
      )}

      {/* Active / Sent */}
      {showActiveCard && (
        <ScrollView
          style={styles.activeScroll}
          contentContainerStyle={styles.activeContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.stateCentered}>
            <View
              style={[
                styles.stateIconWrap,
                stage === "success" ? styles.iconMint : styles.iconDanger,
              ]}
            >
              <Ionicons
                name={
                  stage === "success"
                    ? "checkmark-circle-outline"
                    : "alert-circle-outline"
                }
                size={36}
                color={stage === "success" ? GLASS_GREEN : SOS_RED}
              />
            </View>
            <Text style={styles.stateTitle}>
              {stage === "success"
                ? "Your circle has been alerted"
                : "SOS is active"}
            </Text>
            <Text style={styles.stateSub}>
              {stage === "success"
                ? `${recipientsText} have been notified with your location.`
                : `${recipientsText} can see your SOS and live location.`}
            </Text>
          </View>

          {cancelError && <Text style={styles.errorText}>{cancelError}</Text>}

          <View style={styles.stateActions}>
            <SlideToCancelBar
              onComplete={handleSlideCancelActive}
              reduceMotion={reduceMotion}
              resetToken={slideResetToken}
              label={cancelBusy ? "Cancelling SOS..." : "Slide to cancel SOS"}
              busy={cancelBusy}
            />
            <GlassButton
              variant="secondary"
              onPress={onClose}
              disabled={cancelBusy}
              fullWidth
            >
              Done
            </GlassButton>
          </View>

          {emergencyContacts.length > 0 && (
            <View style={styles.contactsCard}>
              <Text style={styles.contactsTitle}>Call an emergency contact</Text>
              {emergencyContacts.map((contact, idx) => (
                <View
                  key={contact.id}
                  style={[
                    styles.contactRow,
                    idx > 0 && styles.contactRowBorder,
                  ]}
                >
                  <View style={styles.contactInfo}>
                    <Text style={styles.contactName} numberOfLines={1}>
                      {contact.name}
                    </Text>
                    <Text style={styles.contactMeta} numberOfLines={1}>
                      {contact.relationship
                        ? `${contact.relationship} · ${contact.phone}`
                        : contact.phone}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.callButton}
                    activeOpacity={0.75}
                    onPress={() => handleCallContact(contact.phone)}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${contact.name}`}
                  >
                    <Ionicons name="call" size={14} color="#FFFFFF" />
                    <Text style={styles.callText}>Call</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.staySafe}>Stay where you are if it’s safe.</Text>
        </ScrollView>
      )}

      {/* Cancelled */}
      {stage === "cancelled" && (
        <View style={styles.stateBody}>
          <View style={[styles.stateIconWrap, styles.iconMint]}>
            <Ionicons
              name="checkmark-circle-outline"
              size={36}
              color={GLASS_GREEN}
            />
          </View>
          <Text style={styles.stateTitle}>SOS cancelled</Text>
          <Text style={styles.stateSub}>
            Everyone in your circle has been told the SOS was cancelled.
          </Text>
          <View style={styles.stateActions}>
            <GlassButton variant="primary" onPress={onClose} fullWidth>
              Done
            </GlassButton>
          </View>
        </View>
      )}

      {/* Error */}
      {stage === "error" && (
        <View style={styles.stateBody}>
          <View style={[styles.stateIconWrap, styles.iconDanger]}>
            <Ionicons name="alert-circle-outline" size={34} color={SOS_RED} />
          </View>
          <Text style={styles.stateTitle}>SOS failed to send</Text>
          <Text style={styles.stateSub}>
            {error ?? "Check your connection and try again."}
          </Text>
          <View style={styles.stateActions}>
            <GlassButton
              variant="danger"
              onPress={() => void handleSend()}
              fullWidth
            >
              Try again
            </GlassButton>
            <GlassButton variant="secondary" onPress={onClose} fullWidth>
              Dismiss
            </GlassButton>
          </View>
        </View>
      )}
      </ContentSwap>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: "#FFFFFF",
  },
  handleArea: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 6,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D8D6DF",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 14,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SOS_RED_SOFT,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: -0.3,
    color: SOS_INK,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SOS_CLOSE_BG,
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonPressed: {
    backgroundColor: "#E8E6EF",
  },

  body: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
    alignItems: "center",
    gap: 20,
  },

  // --- Trigger ---
  triggerArea: {
    width: 210,
    height: 210,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  triggerHalo: {
    position: "absolute",
    top: 8,
    left: 8,
    width: 194,
    height: 194,
    borderRadius: 97,
    backgroundColor: SOS_HALO,
  },
  // Transparent touch target over the expanding inner face.
  triggerCircle: {
    width: 154,
    height: 154,
    borderRadius: 77,
  },
  // The inner red circle: scales 154→194px on hold to meet the halo.
  triggerInner: {
    position: "absolute",
    top: 28,
    left: 28,
    width: 154,
    height: 154,
    borderRadius: 77,
    backgroundColor: SOS_RED,
  },
  // Label layer above the inner face so text stays put while it grows.
  triggerLabel: {
    position: "absolute",
    top: 28,
    left: 28,
    width: 154,
    height: 154,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  triggerTitle: {
    color: "#FFFFFF",
    fontSize: 21,
    fontWeight: "800",
    lineHeight: 26,
    textAlign: "center",
    letterSpacing: -0.2,
  },
  triggerSub: {
    color: "rgba(255, 255, 255, 0.92)",
    fontSize: 12,
    fontWeight: "500",
    marginTop: 6,
    textAlign: "center",
  },
  noticePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
  },
  noticeText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#166534",
  },
  recipientsFooter: {
    alignItems: "center",
  },
  avatarStack: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarItem: {
    borderRadius: 20,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  avatarOverlap: {
    marginLeft: -8,
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SOS_RED_DARK,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarImage: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarInitial: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  avatarOverflow: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: SOS_RED_DARK,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarOverflowText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  avatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: SOS_RED_DARK,
    alignItems: "center",
    justifyContent: "center",
  },
  recipientsCaption: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: "500",
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },

  // --- Countdown ---
  countdownSubtitle: {
    fontSize: 15,
    lineHeight: 22,
    color: "#4B4659",
    textAlign: "center",
    maxWidth: 290,
  },
  countdownCenter: {
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  countdownSquircle: {
    width: 96,
    height: 96,
    borderRadius: 30,
    backgroundColor: SOS_RED_SOFT,
    borderWidth: 1,
    borderColor: SOS_RED_SOFT_BORDER,
    alignItems: "center",
    justifyContent: "center",
  },
  countdownDigit: {
    fontSize: 40,
    fontWeight: "800",
    color: SOS_RED,
    includeFontPadding: false,
  },

  // --- Slide to cancel bar ---
  slideTrack: {
    width: "100%",
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    backgroundColor: SOS_SLIDE_BG,
    borderWidth: 1,
    borderColor: SOS_SLIDE_BORDER,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    padding: TRACK_PADDING,
    overflow: "hidden",
  },
  slideFill: {
    position: "absolute",
    top: TRACK_PADDING,
    bottom: TRACK_PADDING,
    right: TRACK_PADDING,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: SOS_SLIDE_FILL,
  },
  slideLabelWrap: {
    position: "absolute",
    left: 20,
    right: THUMB_SIZE + 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  slideLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: SOS_SLIDE_TEXT,
    letterSpacing: -0.1,
  },
  slideLabelBusy: {
    left: THUMB_SIZE + 14,
    right: 20,
  },
  slideThumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: SOS_RED,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: SOS_RED,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 3,
  },

  // --- States (sending / active / cancelled / error) ---
  stateBody: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
    alignItems: "center",
  },
  activeScroll: {
    maxHeight: 520,
  },
  activeContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 22,
    gap: 14,
  },
  stateCentered: {
    alignItems: "center",
  },
  sendingBadge: {
    width: 68,
    height: 68,
    borderRadius: 22,
    backgroundColor: SOS_RED,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  stateIconWrap: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  iconMint: {
    backgroundColor: "#ECFDF5",
    borderWidth: 1,
    borderColor: "#A7F3D0",
  },
  iconDanger: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
  },
  stateTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: SOS_INK,
    textAlign: "center",
    marginBottom: 6,
  },
  stateSub: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    maxWidth: 290,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
    color: SOS_RED,
    textAlign: "center",
  },
  stateActions: {
    width: "100%",
    gap: 10,
    marginTop: 6,
  },
  staySafe: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },

  // --- Quick-call emergency contacts ---
  contactsCard: {
    backgroundColor: SOS_CARD_BG,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  contactsTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 4,
  },
  contactRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    gap: 10,
  },
  contactRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(36, 0, 71, 0.08)",
  },
  contactInfo: {
    flex: 1,
    gap: 2,
  },
  contactName: {
    fontSize: 14,
    fontWeight: "600",
    color: SOS_INK,
  },
  preSosContactsWrap: {
    width: "100%",
    gap: 8,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(36, 0, 71, 0.08)",
  },
  preSosContactsLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  preSosContactsRow: {
    flexGrow: 1,
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 4,
  },
  preSosContactChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 5,
    paddingRight: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: SOS_CARD_BG,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.12)",
  },
  preSosCallIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: GLASS_GREEN,
    alignItems: "center",
    justifyContent: "center",
  },
  preSosContactText: {
    fontSize: 13,
    fontWeight: "700",
    color: SOS_INK,
    maxWidth: 110,
  },
  mutedNoticePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#FEF3C7",
    maxWidth: "100%",
  },
  mutedNoticeText: {
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: "600",
    color: "#92400E",
    textAlign: "center",
  },
  contactMeta: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  callButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: SOS_RED,
  },
  callText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
});

SosSheet.displayName = "SosSheet";
