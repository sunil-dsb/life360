import { Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GLASS_PURPLE, GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";
import { sendSOS } from "@/features/locations/services/locations";
import { getDeviceId, getCircleId } from "@/lib/db";

type SosSheetProps = {
  onClose: () => void;
  lat: number;
  lng: number;
};

export function SosSheet({ onClose, lat, lng }: SosSheetProps) {
  const [state, setState] = React.useState<"confirm" | "sending" | "success">("confirm");
  const [error, setError] = React.useState<string | null>(null);

  const handleSend = React.useCallback(async () => {
    const deviceId = await getDeviceId();
    const circleId = await getCircleId();
    if (!deviceId || !circleId) {
      setError("You're not in a circle yet.");
      return;
    }
    setState("sending");
    setError(null);
    try {
      await sendSOS(deviceId, circleId, lat, lng);
      setState("success");
    } catch (e: any) {
      setState("confirm");
      setError(e?.message || "SOS failed to send.");
    }
  }, [lat, lng]);

  const handleDismiss = React.useCallback(() => {
    if (state === "success") {
      setState("confirm");
    }
    onClose();
  }, [state, onClose]);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Ionicons name="alert-circle-outline" size={22} color="#EF4444" />
        <Text style={styles.sheetTitle}>Send SOS</Text>
        <TouchableOpacity style={styles.closeWrap} onPress={onClose}>
          <Ionicons name="close-outline" size={20} color={GLASS_INK} />
        </TouchableOpacity>
      </View>

      {state === "confirm" && (
        <View style={styles.card}>
          <Text style={styles.title}>Send SOS to your Circle?</Text>
          <Text style={styles.subtitle}>
            Your Circle members will be notified with your current location.
          </Text>
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.cancel}
              onPress={onClose}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.send} onPress={handleSend}>
              <Text style={styles.sendText}>Send SOS</Text>
            </TouchableOpacity>
          </View>
          {error && <Text style={styles.errorText}>{error}</Text>}
        </View>
      )}

      {state === "sending" && (
        <View style={styles.card}>
          <Ionicons name="send-outline" size={40} color={GLASS_PURPLE} />
          <Text style={styles.title}>Sending SOS…</Text>
          <Text style={styles.subtitle}>Notifying your Circle members.</Text>
        </View>
      )}

      {state === "success" && (
        <View style={styles.card}>
          <Ionicons name="checkmark-circle-outline" size={40} color="#10B981" />
          <Text style={styles.title}>SOS sent</Text>
          <Text style={styles.subtitle}>
            Your Circle members have been alerted with your location.
          </Text>
          <TouchableOpacity style={styles.done} onPress={handleDismiss}>
            <Text style={styles.doneText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles: Record<string, any> = {
  container: {
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  closeWrap: {
    padding: 4,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  card: {
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 22,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
    marginTop: 14,
    marginBottom: 4,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 14,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 20,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  cancel: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 10,
    borderRadius: 10,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  send: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#EF4444",
  },
  sendText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  errorText: {
    fontSize: 13,
    color: "#EF4444",
    marginTop: 10,
    textAlign: "center",
  },
  done: {
    marginTop: 16,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "rgba(16, 185, 129, 0.10)",
  },
  doneText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#10B981",
  },
};
