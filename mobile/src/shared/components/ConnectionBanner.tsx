import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useConnectionStore } from "@/shared/store/connectionStore";
import { Collapsible } from "./Collapsible";

const BANNER_BG_NO_INTERNET = "#1F1B2D";
const BANNER_BG_SERVER = "#B91C1C";

/**
 * Solid, in-flow offline banner rendered above the navigator stack.
 * Because it lives above `<Stack>` (with top inset absorbed cleanly), it never
 * overlaps or bleeds over the header controls beneath it.
 */
export function ConnectionBanner() {
  const insets = useSafeAreaInsets();
  const status = useConnectionStore((s) => s.status);
  const reason = useConnectionStore((s) => s.reason);
  const lastError = useConnectionStore((s) => s.lastError);
  const retry = useConnectionStore((s) => s.retry);
  const [retrying, setRetrying] = useState(false);

  const visible = status !== "online";
  const isNoInternet = reason === "no-internet";

  const handleRetry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    void retry().finally(() => setRetrying(false));
  }, [retry, retrying]);

  const title = isNoInternet ? "No internet connection" : "Can't reach the server";
  const subtitle = isNoInternet
    ? "Check your Wi-Fi or mobile data."
    : lastError?.message || "We'll reconnect automatically.";

  return (
    <Collapsible open={visible}>
      <View
        style={[
          styles.container,
          {
            paddingTop: insets.top + 8,
            backgroundColor: isNoInternet
              ? BANNER_BG_NO_INTERNET
              : BANNER_BG_SERVER,
          },
        ]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        <View style={styles.contentRow}>
          <View style={styles.iconWrap}>
            <Ionicons
              name={isNoInternet ? "cloud-offline-outline" : "warning-outline"}
              size={18}
              color="#FFFFFF"
            />
          </View>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.retry}
            onPress={handleRetry}
            activeOpacity={0.75}
            disabled={retrying}
            accessibilityRole="button"
            accessibilityLabel="Retry connection"
          >
            {retrying ? (
              <ActivityIndicator size="small" color={isNoInternet ? BANNER_BG_NO_INTERNET : BANNER_BG_SERVER} />
            ) : (
              <Text
                style={[
                  styles.retryText,
                  { color: isNoInternet ? BANNER_BG_NO_INTERNET : BANNER_BG_SERVER },
                ]}
              >
                Retry
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Collapsible>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  contentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  subtitle: {
    fontSize: 11.5,
    color: "rgba(255, 255, 255, 0.86)",
    marginTop: 1,
  },
  retry: {
    minWidth: 64,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  retryText: {
    fontSize: 12.5,
    fontWeight: "700",
  },
});
