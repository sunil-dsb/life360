import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GLASS_RED, GLASS_RADIUS_SM } from "@/shared/theme/glass";
import { useConnectionStore } from "@/shared/store/connectionStore";
import { Presence } from "./Presence";

/**
 * Full-width overlay strip shown only while the backend is unreachable.
 * Dismisses itself on the next successful health check / HTTP response, and
 * offers a manual Retry that spins while probing.
 *
 * Rendered as an absolute overlay above the navigator rather than in flow so
 * showing/hiding it never shifts (or jumps the scroll of) the screen beneath.
 */
export function ConnectionBanner() {
  const insets = useSafeAreaInsets();
  const { status, lastError, retry } = useConnectionStore();
  const [retrying, setRetrying] = useState(false);

  const handleRetry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    void retry().finally(() => setRetrying(false));
  }, [retry, retrying]);

  return (
    <Presence
      visible={status !== "online"}
      from="top"
      distance={18}
      style={[styles.container, { paddingTop: insets.top + 8 }]}
    >
      <View style={styles.row}>
        <Ionicons name="wifi-outline" size={18} color={GLASS_RED} />
        <Text style={styles.text}>Cannot reach the server</Text>
        {lastError && <Text style={styles.sub}>{lastError.message}</Text>}
      </View>
      <TouchableOpacity
        style={styles.retry}
        onPress={handleRetry}
        activeOpacity={0.7}
        disabled={retrying}
      >
        {retrying && (
          <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 6 }} />
        )}
        <Text style={styles.retryText}>{retrying ? "Retrying…" : "Retry"}</Text>
      </TouchableOpacity>
    </Presence>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    elevation: 24,
    backgroundColor: "rgba(239, 68, 68, 0.95)",
    paddingHorizontal: 16,
    paddingBottom: 10,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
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
