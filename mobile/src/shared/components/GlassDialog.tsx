import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { BlurView } from "expo-blur";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useMemo } from "react";

import { useGlassBlurTarget } from "./GlassBlurTarget";
import {
  GLASS_BUTTON_WASH,
  GLASS_BUTTON_WASH_PURPLE,
  GLASS_CARD_WASH,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_INK_ON_PURPLE,
  GLASS_PURPLE,
  GLASS_RADIUS_LG,
  GLASS_RADIUS_MD,
  GLASS_RADIUS_SM,
  GLASS_RED,
  GLASS_GREEN,
  glassShadow,
} from "@/shared/theme/glass";

type GlassDialogTone = "default" | "danger" | "success";

type GlassDialogProps = {
  visible: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: GlassDialogTone;
  title: string;
  message?: string;
  children?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  error?: string | null;
  onConfirm?: () => void;
  onCancel?: () => void;
};

function toneColor(tone: GlassDialogTone): string {
  switch (tone) {
    case "danger":
      return GLASS_RED;
    case "success":
      return GLASS_GREEN;
    default:
      return GLASS_PURPLE;
  }
}

export function GlassDialog({
  visible,
  icon,
  tone = "default",
  title,
  message,
  children,
  confirmLabel,
  cancelLabel,
  loading = false,
  error = null,
  onConfirm,
  onCancel,
}: GlassDialogProps) {
  const hasCancel = !!cancelLabel && !!onCancel;
  const hasConfirm = !!confirmLabel && !!onConfirm;
  const isSingleButton = hasConfirm && !hasCancel;
  const accent = toneColor(tone);

  const iconWash = useMemo<{ backgroundColor: string }>(() => {
    switch (tone) {
      case "danger":
        return { backgroundColor: "rgba(239, 68, 68, 0.12)" };
      case "success":
        return { backgroundColor: "rgba(16, 185, 129, 0.12)" };
      default:
        return { backgroundColor: "rgba(124, 58, 237, 0.12)" };
    }
  }, [tone]);

  const blurTarget = useGlassBlurTarget();

  const renderCard = () => {
    const cardChildren = (
      <>
        {/* White wash to make the tint visible above the blur */}
        <View style={styles.cardWash} />

        {/* Icon chip */}
        {icon && (
          <View style={[styles.iconChip, iconWash]}>
            <Ionicons name={icon} size={24} color={accent} />
          </View>
        )}

        {/* Title */}
        <Text style={[styles.title, icon ? styles.titleWithIcon : undefined]}>
          {title}
        </Text>

        {/* Message */}
        {message ? <Text style={styles.message}>{message}</Text> : null}

        {/* Custom children (invite-code chip, etc.) */}
        {children}

        {/* Inline error */}
        {error ? (
          <View style={styles.errorBox}>
            <Ionicons
              name="alert-circle-outline"
              size={16}
              color={GLASS_RED}
              style={styles.errorIcon}
            />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {/* Buttons */}
        <View style={styles.buttonRow}>
          {cancelLabel && onCancel ? (
            <TouchableOpacity
              style={[
                styles.button,
                styles.cancelButton,
                isSingleButton && styles.buttonFull,
                loading && styles.buttonDisabled,
              ]}
              onPress={onCancel}
              disabled={loading}
              activeOpacity={0.7}
            >
              <Text style={styles.cancelText}>{cancelLabel}</Text>
            </TouchableOpacity>
          ) : null}
          {confirmLabel && onConfirm ? (
            <TouchableOpacity
              style={[
                styles.button,
                {
                  backgroundColor:
                    accent === GLASS_RED
                      ? "rgba(239, 68, 68, 0.15)"
                      : GLASS_BUTTON_WASH_PURPLE,
                },
                isSingleButton && styles.buttonFull,
                loading && styles.buttonDisabled,
              ]}
              onPress={onConfirm}
              disabled={loading}
              activeOpacity={0.7}
            >
              {loading ? (
                <ActivityIndicator
                  size="small"
                  color={accent === GLASS_RED ? GLASS_RED : GLASS_INK_ON_PURPLE}
                />
              ) : (
                <Text
                  style={[
                    styles.confirmText,
                    {
                      color:
                        accent === GLASS_RED ? GLASS_RED : GLASS_INK_ON_PURPLE,
                    },
                  ]}
                >
                  {confirmLabel}
                </Text>
              )}
            </TouchableOpacity>
          ) : null}
        </View>
      </>
    );

    if (blurTarget.current) {
      return (
        <BlurView
          intensity={60}
          tint="default"
          blurMethod="dimezisBlurViewSdk31Plus"
          blurTarget={blurTarget}
          style={styles.card}
          accessibilityRole="alert"
        >
          {cardChildren}
        </BlurView>
      );
    }

    // No blur target available (e.g. outside a GlassBlurTarget provider):
    // fall back to a plain wash card instead of warning.
    return (
      <View style={[styles.card, { backgroundColor: GLASS_CARD_WASH }]}>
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
      onRequestClose={onCancel}
    >
      <Pressable
        style={styles.backdrop}
        onPress={loading ? undefined : onCancel}
        accessibilityViewIsModal
        accessibilityRole="none"
      >
        <Pressable
          // The outer pressable absorbs backdrop tap propagation
          onPress={() => {
            /* absorb taps on the card so they don't dismiss */
          }}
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
    backgroundColor: "rgba(10, 8, 24, 0.38)",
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
    ...glassShadow(12),
  },
  cardWash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: GLASS_CARD_WASH,
  },
  iconChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    color: GLASS_INK,
    textAlign: "center",
  },
  titleWithIcon: {
    marginTop: 0,
  },
  message: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 8,
    lineHeight: 20,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "rgba(239, 68, 68, 0.08)",
    borderRadius: GLASS_RADIUS_SM,
    padding: 10,
    marginTop: 12,
    width: "100%",
  } as any,
  errorIcon: {
    marginRight: 6,
    marginTop: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: GLASS_RED,
    lineHeight: 18,
  },
  buttonRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 10,
    marginTop: 20,
    width: "100%",
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: GLASS_RADIUS_MD,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
  },
  buttonFull: {
    flex: 0,
    minWidth: 160,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  cancelButton: {
    backgroundColor: GLASS_BUTTON_WASH,
    ...glassShadow(4),
  },
  cancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  confirmText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
