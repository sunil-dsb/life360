import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import QRCode from "react-native-qrcode-svg";

import { GlassButton } from "@/shared/components/GlassButton";
import { ModalSheet } from "@/shared/components/ModalSheet";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  glassShadow,
} from "@/shared/theme/glass";
import {
  buildInviteUrl,
  type CircleInvite,
} from "@/features/circles/services/invites";

type InviteQrSheetProps = {
  visible: boolean;
  circleName: string | null;
  invite: CircleInvite | null;
  onClose: () => void;
};

/**
 * Scannable QR presentation of an active circle invite. Rendered as an opaque
 * white sheet (rather than frosted glass) so the code stays crisp and easy to
 * scan from another phone.
 */
export function InviteQrSheet({
  visible,
  circleName,
  invite,
  onClose,
}: InviteQrSheetProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  if (!invite) return null;

  const qrSize = Math.max(164, Math.min(212, windowWidth - 136));
  const expiry = new Date(invite.expiresAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      backdropColor="rgba(10, 8, 24, 0.44)"
      style={[styles.sheetWrap, { alignSelf: "center" }]}
    >
      <View
        style={[
          styles.sheet,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
        accessibilityViewIsModal
      >
            <View style={styles.handle} />

            <View style={styles.header}>
              <View style={styles.headerIcon}>
                <Ionicons
                  name="qr-code-outline"
                  size={20}
                  color={GLASS_PURPLE}
                />
              </View>
              <View style={styles.headerText}>
                <Text style={styles.title} numberOfLines={1}>
                  {circleName?.trim() || "Your circle"}
                </Text>
                <Text style={styles.subtitle}>Scan to join this circle</Text>
              </View>
              <Pressable
                style={({ pressed }) => [
                  styles.closeButton,
                  pressed && styles.pressed,
                ]}
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close QR code"
              >
                <Ionicons name="close" size={20} color={GLASS_INK_MUTED} />
              </Pressable>
            </View>

            <View style={styles.qrWell}>
              <View style={styles.qrPlate}>
                <QRCode
                  value={buildInviteUrl(invite.token)}
                  size={qrSize}
                  backgroundColor="#FFFFFF"
                  color="#240047"
                />
              </View>
            </View>

            <View style={styles.codeChip}>
              <Text style={styles.codeLabel}>CODE</Text>
              <Text style={styles.code}>{invite.code}</Text>
            </View>
            <Text style={styles.expiry}>Expires {expiry}</Text>

            <GlassButton
              variant="primary"
              height={48}
              radius={16}
              onPress={onClose}
              accessibilityLabel="Close QR code"
            >
              Done
            </GlassButton>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10, 8, 24, 0.44)",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  sheetWrap: {
    width: "100%",
    maxWidth: 440,
  },
  sheet: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    alignItems: "stretch",
    ...glassShadow(18),
  },
  handle: {
    width: 38,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#D9D5E3",
    alignSelf: "center",
    marginBottom: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
  },
  subtitle: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(58, 58, 62, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.65,
  },
  qrWell: {
    alignSelf: "center",
    marginTop: 16,
    marginBottom: 12,
    padding: 12,
    borderRadius: 24,
    backgroundColor: "#F5F2FC",
  },
  qrPlate: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
  },
  codeChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.07)",
  },
  codeLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 1,
    color: GLASS_INK_MUTED,
  },
  code: {
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 2.5,
    color: GLASS_INK,
    fontFamily: "monospace",
  },
  expiry: {
    fontSize: 12.5,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 16,
  },
});
