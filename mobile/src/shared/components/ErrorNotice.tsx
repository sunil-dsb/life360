import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback } from "react";

import {
  BUTTON_ACCENT_PURPLE,
  elevatedButtonStyle,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_RADIUS_LG,
  GLASS_RED,
  glassShadow,
} from "@/shared/theme/glass";
import { formatUserFacingError, isNetworkError } from "@/shared/utils/errorMessage";

type ErrorNoticeProps = {
  title: string;
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
  /**
   * "inline" fills a container/screen (default).
   * "overlay" floats a crisp solid white card over a subtle scrim (e.g. map).
   */
  variant?: "inline" | "overlay";
};

export function ErrorNotice({
  title,
  message,
  onRetry,
  retrying,
  variant = "inline",
}: ErrorNoticeProps) {
  const handleRetry = useCallback(() => {
    void onRetry?.();
  }, [onRetry]);

  const offlineLike = message ? isNetworkError(message) : false;
  const displayMessage = message ? formatUserFacingError(message) : undefined;
  const iconName = offlineLike ? "cloud-offline-outline" : "alert-circle-outline";
  const isOverlay = variant === "overlay";

  return (
    <View
      style={isOverlay ? styles.overlayBackdrop : styles.container}
      pointerEvents={isOverlay ? "auto" : "box-none"}
    >
      <View style={[styles.card, isOverlay && styles.overlayCard]}>
        <View style={[styles.iconChip, offlineLike && styles.iconChipMuted]}>
          <Ionicons
            name={iconName}
            size={24}
            color={offlineLike ? GLASS_INK : GLASS_RED}
          />
        </View>
        <Text style={styles.title}>{title}</Text>
        {displayMessage ? <Text style={styles.message}>{displayMessage}</Text> : null}
        {onRetry ? (
          <TouchableOpacity
            style={styles.retry}
            onPress={handleRetry}
            activeOpacity={0.75}
            disabled={retrying}
            accessibilityRole="button"
            accessibilityLabel="Retry"
          >
            {retrying ? (
              <ActivityIndicator
                size="small"
                color="#7C3AED"
                style={{ marginRight: 6 }}
              />
            ) : null}
            <Text style={styles.retryText}>{retrying ? "Trying…" : "Retry"}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  overlayBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(15, 9, 30, 0.22)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    zIndex: 35,
  },
  card: {
    alignItems: "center",
  },
  overlayCard: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: "#FFFFFF",
    borderRadius: GLASS_RADIUS_LG,
    paddingHorizontal: 24,
    paddingVertical: 24,
    ...glassShadow(16),
  },
  iconChip: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "rgba(239, 68, 68, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  iconChipMuted: {
    backgroundColor: "#F3F1F8",
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 6,
    textAlign: "center",
  },
  message: {
    fontSize: 13.5,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 20,
    marginHorizontal: 4,
  },
  retry: {
    marginTop: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
    ...elevatedButtonStyle("secondary", "compact"),
  },
  retryText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
});
