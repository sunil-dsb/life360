import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Vibration,
} from "react-native";
import { BlurView } from "expo-blur";
import Ionicons from "@expo/vector-icons/Ionicons";
import Animated, {
  cancelAnimation,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useMotionPreference } from "@/shared/motion/MotionProvider";

import { useGlassBlurTarget } from "@/shared/components/GlassBlurTarget";
import {
  BUTTON_INK_ROSE,
  BUTTON_RADIUS,
  elevatedButtonStyle,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_RED,
  GLASS_RADIUS_LG,
  GLASS_CARD_WASH,
  glassShadow,
} from "@/shared/theme/glass";
import { haversineMeters } from "@/features/locations/utils/geo";
import { useReverseGeocode } from "@/features/locations/hooks/useReverseGeocode";

type SosAlert = {
  eventId?: string | null;
  userId: string;
  displayName: string | null;
  lat: number;
  lng: number;
  receivedAt: number;
};

type SosAlertDialogProps = {
  visible: boolean;
  alert: SosAlert | null;
  myUserId: string | null;
  myLat: number | null;
  myLng: number | null;
  onDismiss: () => void;
  onViewOnMap: (alert: SosAlert) => void;
  onCancelSos?: (alert: SosAlert) => Promise<void> | void;
};

/**
 * Full-attention incoming-SOS dialog. Replaces the native Alert that fired for
 * every circle member , including the sender.
 *
 * Design notes:
 *  - Dark red-tinted scrim so it reads as an emergency, not a form.
 *  - No backdrop-tap dismissal: an emergency alert shouldn't vanish from a stray
 *    tap. Hardware back still dismisses via `onRequestClose`.
 *  - Vibrates on receipt, pulses a red badge, and shows the sender's name,
 *    address, distance from you and when it arrived.
 *  - De-dup is owned by the caller (MapScreen keeps the last alert id so a
 *    reconnect storm doesn't re-alert).
 */
export function SosAlertDialog({
  visible,
  alert,
  myUserId,
  myLat,
  myLng,
  onDismiss,
  onViewOnMap,
  onCancelSos,
}: SosAlertDialogProps) {
  const { address } = useReverseGeocode(
    alert?.lat ?? null,
    alert?.lng ?? null,
  );
  const alertKey = alert
    ? `${alert.eventId ?? alert.userId}:${alert.receivedAt}`
    : "";
  // Cancel state is scoped to the current alert without a reset effect.
  const [cancelState, setCancelState] = useState<{
    key: string;
    busy: boolean;
    error: string | null;
  } | null>(null);
  const cancelBusy = cancelState?.key === alertKey && cancelState.busy;
  const cancelError =
    cancelState?.key === alertKey ? cancelState.error : null;
  const distanceMeters = useMemo(() => {
    if (!alert || myLat == null || myLng == null) return null;
    return haversineMeters(myLat, myLng, alert.lat, alert.lng);
  }, [alert, myLat, myLng]);

  // Pulse ring on the SOS badge while the dialog is visible.
  const pulse = useSharedValue(1);
  const reduceMotion = useMotionPreference();
  useEffect(() => {
    if (visible && !reduceMotion) {
      pulse.value = withRepeat(withTiming(1.6, { duration: 1400 }), -1, true);
    } else {
      cancelAnimation(pulse);
      pulse.value = 1;
    }
    return () => cancelAnimation(pulse);
  }, [visible, pulse, reduceMotion]);

  // Vibrate once when the alert first becomes visible.
  const announcedRef = React.useRef(false);
  useEffect(() => {
    if (visible && !announcedRef.current) {
      announcedRef.current = true;
      Vibration.vibrate([0, 400, 200, 400]);
    }
    if (!visible) announcedRef.current = false;
  }, [visible]);

  const [whenText, setWhenText] = useState<string>("just now");
  useEffect(() => {
    // Do not keep a one-second timer alive while the dialog is hidden.
    if (!visible) return undefined;
    const tick = () => {
      if (!alert) {
        setWhenText("just now");
        return;
      }
      const delta = Date.now() - alert.receivedAt;
      setWhenText(delta < 10000 ? "just now" : `${Math.round(delta / 1000)}s ago`);
    };
    const handle = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(handle);
      clearInterval(interval);
    };
  }, [alert, visible]);

  const senderName = alert?.displayName ?? "A circle member";
  const distanceText = distanceMeters != null
    ? distanceMeters < 1000
      ? `${Math.round(distanceMeters)} m away`
      : `${(distanceMeters / 1000).toFixed(1)} km away`
    : null;

  const isSelf = myUserId ? myUserId === alert?.userId : false;

  const handleCancelSos = useCallback(async () => {
    if (!alert || !onCancelSos || cancelBusy) return;
    setCancelState({ key: alertKey, busy: true, error: null });
    try {
      await onCancelSos(alert);
      setCancelState({ key: alertKey, busy: false, error: null });
    } catch (e) {
      setCancelState({
        key: alertKey,
        busy: false,
        error:
          e instanceof Error ? e.message : "Could not cancel SOS. Please try again.",
      });
    }
  }, [alert, alertKey, onCancelSos, cancelBusy]);

  const blurTarget = useGlassBlurTarget();

  const renderCard = () => {
    const cardChildren = (
      <>
        <View style={styles.cardWash} />

        {/* Pulsing SOS badge */}
        <Animated.View style={[styles.iconChip, { transform: [{ scale: pulse }] }]}>
          <Ionicons name="alert-circle-outline" size={30} color={GLASS_RED} />
        </Animated.View>

        <View style={styles.headerRow}>
          <Text style={styles.brow} accessibilityRole="none">
            🚨 SOS
          </Text>
          <Text style={styles.closeHint} accessibilityLabel="Dismiss alert">
            Dismiss
          </Text>
        </View>

        <Text style={styles.title}>
          {senderName} needs help
        </Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>At</Text>
          <Text style={styles.metaValue}>{address ?? "location unavailable"}</Text>
        </View>
        {distanceText ? (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Distance</Text>
            <Text style={styles.metaValue}>{distanceText}</Text>
          </View>
        ) : null}
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Received</Text>
          <Text style={styles.metaValue}>{whenText}</Text>
        </View>

        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.button, styles.primaryButton]}
            onPress={() => {
              if (!alert) return;
              onViewOnMap(alert);
            }}
            activeOpacity={0.8}
            disabled={isSelf}
          >
            <Text style={styles.primaryText}>{isSelf ? "It's you" : "View on map"}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, styles.secondaryButton]}
            onPress={onDismiss}
            activeOpacity={0.8}
          >
            <Text style={styles.secondaryText}>Dismiss</Text>
          </TouchableOpacity>
        </View>
        {onCancelSos && !isSelf ? (
          <>
            {cancelError ? (
              <Text style={styles.cancelError}>{cancelError}</Text>
            ) : null}
            <TouchableOpacity
              style={styles.cancelSosButton}
              onPress={() => void handleCancelSos()}
              activeOpacity={0.8}
              disabled={cancelBusy}
              accessibilityRole="button"
              accessibilityLabel="Cancel SOS for everyone"
            >
              <View style={styles.cancelSosRow}>
                {cancelBusy ? (
                  <ActivityIndicator size="small" color={GLASS_RED} />
                ) : null}
                <Text style={styles.cancelSosText}>Cancel SOS for everyone</Text>
              </View>
            </TouchableOpacity>
          </>
        ) : null}
      </>
    );

    if (blurTarget.current) {
      return (
        <BlurView
          intensity={60}
          tint="default"
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={blurTarget}
          style={[styles.card, styles.redHairline]}
          accessibilityRole="alert"
          accessible
          accessibilityLabel={`SOS from ${senderName}`}
        >
          {cardChildren}
        </BlurView>
      );
    }

    return (
      <View style={[styles.card, styles.redHairline, { backgroundColor: GLASS_CARD_WASH }]}>
        {cardChildren}
      </View>
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onDismiss}
    >
      <Pressable
        style={styles.backdrop}
        onPress={onDismiss}
        accessibilityViewIsModal
        accessibilityRole="none"
      >
        <Pressable
          // Absorb card taps so they don't dismiss via the backdrop.
          onPress={() => {}}
        >
          {renderCard()}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(30, 6, 10, 0.55)", // dark red-tinted emergency scrim
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 340,
    borderRadius: GLASS_RADIUS_LG,
    padding: 24,
    alignItems: "center",
    overflow: "hidden",
    ...glassShadow(20),
  },
  redHairline: {
    borderTopWidth: 2,
    borderTopColor: GLASS_RED,
  },
  cardWash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(255, 255, 255, 0.80)",
  },
  iconChip: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "rgba(239, 68, 68, 0.14)",
    borderWidth: 2,
    borderColor: GLASS_RED,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
    overflow: "hidden",
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    width: "100%",
    marginBottom: 4,
  },
  brow: {
    fontSize: 12,
    fontWeight: "800",
    color: GLASS_RED,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  closeHint: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
    marginBottom: 16,
    lineHeight: 26,
  },
  metaRow: {
    flexDirection: "row",
    width: "100%",
    marginVertical: 6,
  },
  metaLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    width: 70,
  },
  metaValue: {
    fontSize: 14,
    color: GLASS_INK,
    textAlign: "right",
    flex: 1,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 22,
    width: "100%",
  },
  button: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: BUTTON_RADIUS,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
  },
  primaryButton: {
    ...elevatedButtonStyle("danger", "compact"),
  },
  primaryText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  secondaryButton: {
    ...elevatedButtonStyle("rose", "compact"),
  },
  secondaryText: {
    fontSize: 15,
    fontWeight: "600",
    color: BUTTON_INK_ROSE,
  },
  cancelError: {
    fontSize: 12,
    color: GLASS_RED,
    textAlign: "center",
    marginTop: 10,
  },
  // keep the cancel button geometry stable when the error appears
  cancelSosButton: {
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 36,
  },
  cancelSosRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  cancelSosText: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_RED,
    textDecorationLine: "underline",
  },
});

SosAlertDialog.displayName = "SosAlertDialog";
