import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback } from "react";

import { GLASS_RED, GLASS_RADIUS_SM } from "@/shared/theme/glass";
import { useConnectionStore } from "@/shared/store/connectionStore";

/**
 * Full-width strip shown only while the backend is unreachable. Dismisses
 * itself on the next successful health check / HTTP response, and offers a
 * manual Retry that spins while probing.
 */
export function ConnectionBanner() {
  const { status, lastError, retry } = useConnectionStore();

  const handleRetry = useCallback(() => {
    void retry();
  }, [retry]);

  if (status === "online") return null;

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Ionicons name="wifi-outline" size={18} color={GLASS_RED} />
        <Text style={styles.text}>Cannot reach the server</Text>
        {lastError && <Text style={styles.sub}>{lastError.message}</Text>}
      </View>
      <TouchableOpacity style={styles.retry} onPress={handleRetry} activeOpacity={0.7}>
        <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 6 }} />
        <Text style={styles.retryText}>Retry</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: "rgba(239, 68, 68, 0.92)",
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  text: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  sub: {
    fontSize: 11,
    color: "rgba(255, 255, 255, 0.85)",
  },
  retry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: GLASS_RADIUS_SM,
    backgroundColor: "rgba(255, 255, 255, 0.15)",
  },
  retryText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
});
