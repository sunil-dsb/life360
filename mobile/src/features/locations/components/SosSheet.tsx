import { Text, TouchableOpacity, View, Pressable } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback } from "react";

import { SheetHeader } from "@/shared/components/SheetHeader";
import {
  BUTTON_INK_MINT,
  elevatedButtonStyle,
  GLASS_PURPLE,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_RED,
  GLASS_GREEN,
} from "@/shared/theme/glass";
import { sendSOS } from "@/features/locations/services/locations";
import { getCircleId } from "@/lib/db";
import { getCurrentUserId } from "@/lib/supabase";

type SosSheetProps = {
  onClose: () => void;
  lat: number;
  lng: number;
  /** How many other circle members will be notified. Shown in the confirm copy. */
  memberCount?: number;
  /** Currently active SOS owned by this user, if any. */
  activeSosId?: string | null;
  /** Called after a new SOS event is created. */
  onSent?: (eventId: string) => void;
  /** Cancels the active SOS for the whole circle. */
  onCancelSos?: (eventId: string) => Promise<void>;
};

const HOLD_MS = 1500;

export function SosSheet({
  onClose,
  lat,
  lng,
  memberCount = 0,
  activeSosId = null,
  onSent,
  onCancelSos,
}: SosSheetProps) {
  const [state, setState] = React.useState<
    "confirm" | "sending" | "success" | "error" | "cancelled"
  >("confirm");
  const [error, setError] = React.useState<string | null>(null);
  const [sentEventId, setSentEventId] = React.useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  const holdProgress = useSharedValue(0);
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHoldingRef = React.useRef(false);

  const activeId = sentEventId ?? activeSosId ?? null;

  const targetFillStyle = useAnimatedStyle(() => ({
    transform: [{ scale: holdProgress.value }],
  }));

  const handleSend = useCallback(async () => {
    const userId = await getCurrentUserId();
    const circleId = await getCircleId();
    if (!userId || !circleId) {
      setState("error");
      setError("You're not in a circle yet.");
      return;
    }
    setState("sending");
    setError(null);
    setCancelError(null);
    try {
      const result = await sendSOS(circleId, lat, lng);
      setSentEventId(result.eventId);
      onSent?.(result.eventId);
      setState("success");
    } catch (e: any) {
      setState("error");
      setError(e?.message || "SOS failed to send.");
    }
  }, [lat, lng, onSent]);

  const startHold = useCallback(() => {
    if (state !== "confirm") return;
    isHoldingRef.current = true;
    // eslint-disable-next-line react-hooks/immutability
    holdProgress.value = 0;
    holdTimerRef.current = setTimeout(() => {
      isHoldingRef.current = false;
      holdProgress.value = 1;
      void handleSend();
    }, HOLD_MS);
    holdProgress.value = withTiming(1, { duration: HOLD_MS });
  }, [state, handleSend, holdProgress]);

  const cancelHold = useCallback(() => {
    if (!isHoldingRef.current) return;
    isHoldingRef.current = false;
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    // eslint-disable-next-line react-hooks/immutability
    holdProgress.value = withTiming(0, { duration: 200 });
  }, [holdProgress]);

  const handleDismiss = useCallback(() => {
    if (state === "success" || state === "error" || state === "cancelled") {
      setState("confirm");
      setError(null);
      setCancelError(null);
      setSentEventId(null);
    }
    onClose();
  }, [state, onClose]);

  const handleCancelSos = useCallback(async () => {
    if (!activeId || cancelBusy) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      if (onCancelSos) {
        await onCancelSos(activeId);
      }
      setSentEventId(null);
      setState("cancelled");
    } catch (e: any) {
      setCancelError(e?.message || "Could not cancel SOS. Please try again.");
    } finally {
      setCancelBusy(false);
    }
  }, [activeId, cancelBusy, onCancelSos]);

  const recipientsText = memberCount > 0
    ? `${memberCount} circle member${memberCount === 1 ? "" : "s"}`
    : "your circle";

  const showActiveCard =
    !!activeId && state !== "sending" && state !== "cancelled";

  return (
    <View>
      <SheetHeader
        leadingIcon="alert-circle-outline"
        leadingColor={GLASS_RED}
        title="Send SOS"
        onClose={onClose}
      />

      <View style={styles.content}>
        {state === "confirm" && !activeId && (
          <View style={styles.confirm}>
            {/* Hold-to-send target */}
            <Pressable
              style={styles.target}
              onPressIn={startHold}
              onPressOut={cancelHold}
              hitSlop={20}
              accessibilityRole="button"
              accessibilityLabel="Hold to send SOS"
            >
              <Animated.View style={[styles.targetFill, targetFillStyle]} />
              <Ionicons
                name="alert-circle-outline"
                size={44}
                color={GLASS_RED}
                style={styles.targetIcon}
              />
            </Pressable>

            <Text style={styles.holdHint}>
              Hold to send SOS
            </Text>

            <View style={styles.recipients}>
              <Ionicons name="people-outline" size={16} color={GLASS_INK_MUTED} />
              <Text style={styles.recipientsText}>
                Your location will be shared with {recipientsText}.
              </Text>
            </View>

            {error && <Text style={styles.errorText}>{error}</Text>}

            <TouchableOpacity style={styles.cancelRow} onPress={onClose}>
              <Ionicons name="close-outline" size={18} color={GLASS_INK_MUTED} />
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

        {state === "sending" && (
          <View style={styles.stateCard}>
            <Animated.View style={[styles.badge]}>
              <Ionicons name="send-outline" size={32} color="#FFFFFF" />
            </Animated.View>
            <Text style={styles.stateTitle}>Alerting your circle</Text>
            <Text style={styles.stateSub}>They’ll get your live location immediately.</Text>
          </View>
        )}

        {showActiveCard && (
          <View style={styles.stateCard}>
            <View style={styles.checkWrap}>
              <Ionicons
                name={state === "success" ? "checkmark-circle-outline" : "alert-circle-outline"}
                size={40}
                color={state === "success" ? GLASS_GREEN : GLASS_RED}
              />
            </View>
            <Text style={styles.stateTitle}>
              {state === "success"
                ? "Your circle has been alerted"
                : "SOS is active"}
            </Text>
            <Text style={styles.stateSub}>
              {state === "success"
                ? `${recipientsText} have been notified with your location.`
                : `${recipientsText} can see your SOS and location.`}
            </Text>
            {cancelError && <Text style={styles.errorText}>{cancelError}</Text>}
            <TouchableOpacity
              style={styles.cancelSosButton}
              onPress={() => void handleCancelSos()}
              disabled={cancelBusy}
              accessibilityRole="button"
              accessibilityLabel="Cancel SOS for everyone"
            >
              <Text style={styles.cancelSosText}>
                {cancelBusy ? "Cancelling SOS..." : "Cancel SOS"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.done} onPress={handleDismiss}>
              <Text style={styles.doneText}>Done</Text>
            </TouchableOpacity>
            <Text style={styles.staySafe}>Stay where you are if it’s safe.</Text>
          </View>
        )}

        {state === "cancelled" && (
          <View style={styles.stateCard}>
            <View style={styles.checkWrap}>
              <Ionicons name="checkmark-circle-outline" size={40} color={GLASS_GREEN} />
            </View>
            <Text style={styles.stateTitle}>SOS cancelled</Text>
            <Text style={styles.stateSub}>
              Everyone in your circle has been told the SOS was cancelled.
            </Text>
            <TouchableOpacity style={styles.done} onPress={handleDismiss}>
              <Text style={styles.doneText}>Done</Text>
            </TouchableOpacity>
          </View>
        )}

        {state === "error" && (
          <View style={styles.stateCard}>
            <View style={styles.errorWrap}>
              <Ionicons name="alert-circle-outline" size={32} color={GLASS_RED} />
            </View>
            <Text style={styles.stateTitle}>SOS failed to send</Text>
            <Text style={styles.stateSub}>
              {error ?? "Check your connection and try again."}
            </Text>
            <View style={styles.errorActions}>
              <TouchableOpacity style={styles.retry} onPress={handleSend}>
                <Text style={styles.retryText}>Try again</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.cancelRow} onPress={handleDismiss}>
                <Text style={styles.cancelText}>Dismiss</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles: Record<string, any> = {
  content: {
    padding: 16,
    gap: 16,
  },
  confirm: {
    alignItems: "center",
  },
  target: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    borderWidth: 3,
    borderColor: "rgba(239, 68, 68, 0.35)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  targetFill: {
    position: "absolute",
    inset: 0,
    borderRadius: 60,
    backgroundColor: "rgba(239, 68, 68, 0.90)",
  },
  targetIcon: {
    position: "absolute",
    zIndex: 2,
  },
  holdHint: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 14,
  },
  recipients: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  recipientsText: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    lineHeight: 18,
  },
  errorText: {
    fontSize: 12,
    color: GLASS_RED,
    marginTop: 8,
    textAlign: "center",
  },
  cancelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 14,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  stateCard: {
    alignItems: "center",
  },
  badge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: GLASS_PURPLE,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 14,
  },
  checkWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(16, 185, 129, 0.14)",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.35)",
  },
  stateTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 6,
    textAlign: "center",
  },
  stateSub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 16,
    width: 260,
  },
  done: {
    marginTop: 4,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 999,
    ...elevatedButtonStyle("mint", "compact"),
  },
  doneText: {
    fontSize: 14,
    fontWeight: "600",
    color: BUTTON_INK_MINT,
  },
  staySafe: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 12,
  },
  errorWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.30)",
  },
  errorActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 16,
  },
  retry: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    ...elevatedButtonStyle("danger", "compact"),
  },
  retryText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  cancelSosButton: {
    marginTop: 4,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    ...elevatedButtonStyle("danger", "compact"),
  },
  cancelSosText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
};

SosSheet.displayName = "SosSheet";