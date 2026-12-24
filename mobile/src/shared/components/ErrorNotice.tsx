import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback } from "react";

import {
  BUTTON_ACCENT_PURPLE,
  elevatedButtonStyle,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_RED,
} from "@/shared/theme/glass";

type ErrorNoticeProps = {
  title: string;
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
};

export function ErrorNotice({ title, message, onRetry, retrying }: ErrorNoticeProps) {
  const handleRetry = useCallback(() => {
    void onRetry?.();
  }, [onRetry]);

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Ionicons name="alert-circle-outline" size={28} color={GLASS_RED} />
        <Text style={styles.title}>{title}</Text>
        {message && <Text style={styles.message}>{message}</Text>}
        {onRetry && (
          <TouchableOpacity style={styles.retry} onPress={handleRetry} activeOpacity={0.7}>
            {retrying ? (
              <ActivityIndicator
                size="small"
                color="#7C3AED"
                style={{ marginRight: 6 }}
              />
            ) : null}
            <Text style={styles.retryText}>{retrying ? "Trying…" : "Retry"}</Text>
          </TouchableOpacity>
        )}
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
  card: {
    alignItems: "center",
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 12,
    marginBottom: 8,
    textAlign: "center",
  },
  message: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 20,
    marginHorizontal: 4,
  },
  retry: {
    marginTop: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    ...elevatedButtonStyle("secondary", "compact"),
  },
  retryText: {
    fontSize: 13,
    fontWeight: "600",
    color: BUTTON_ACCENT_PURPLE,
  },
});
