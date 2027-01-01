import { useEffect, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";

import {
  Collapsible,
  ContentSwap,
  GlassButton,
  Skeleton,
  SkeletonGroup,
} from "@/shared/components";
import { GLASS_INK_ON_PURPLE, GLASS_PURPLE, GLASS_RADIUS_MD } from "@/shared/theme/glass";
import { useInviteStore } from "../store/inviteStore";
import { parseInviteInput } from "../services/invites";

export default function QrScannerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const setPendingToken = useInviteStore((s) => s.setPendingToken);
  const setScannedCode = useInviteStore((s) => s.setScannedCode);

  const [permission, requestPermission] = useCameraPermissions();
  const [scanError, setScanError] = useState<string | null>(null);
  const handledRef = useRef(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const handleClose = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/join-circle");
  };

  const handleEnterManually = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/join-circle");
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (handledRef.current) return;
    const parsed = parseInviteInput(result.data ?? "");
    if (!parsed) {
      // Some other QR code: tell the user and keep scanning.
      handledRef.current = true;
      setScanError("That QR code isn't a SafeCordon invite. Try another one.");
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        handledRef.current = false;
        setScanError(null);
      }, 2000);
      return;
    }
    handledRef.current = true;
    if (parsed.kind === "token") {
      setPendingToken(parsed.token);
      router.replace(`/join/${parsed.token}`);
    } else {
      // Return to the join screen that opened the scanner with the code
      // prefilled instead of jumping to a different screen.
      setScannedCode(parsed.code);
      if (router.canGoBack()) router.back();
      else router.replace("/join-circle");
    }
  };

  const scannerState = !permission
    ? "checking"
    : !permission.granted
      ? "denied"
      : "camera";
  const paddedBg = {
    paddingTop: insets.top,
    paddingBottom: insets.bottom,
  };

  return (
    <View
      style={[
        styles.container,
        scannerState !== "camera" && styles.darkBg,
      ]}
    >
      <StatusBar style="light" />
      <ContentSwap stateKey={scannerState} fill>
        {scannerState === "checking" ? (
          <View style={[styles.center, paddedBg]}>
            <SkeletonGroup style={styles.permissionCard}>
              <Skeleton
                width={40}
                height={40}
                radius={20}
                style={styles.skeletonCenter}
              />
              <Skeleton
                width="68%"
                height={20}
                radius={6}
                style={styles.skeletonCenter}
              />
              <Skeleton width="100%" height={14} radius={5} />
              <Skeleton
                width="84%"
                height={14}
                radius={5}
                style={styles.skeletonCenter}
              />
              <Skeleton
                width="100%"
                height={52}
                radius={GLASS_RADIUS_MD}
              />
              <Skeleton
                width="100%"
                height={50}
                radius={GLASS_RADIUS_MD}
              />
              <Skeleton
                width="100%"
                height={48}
                radius={GLASS_RADIUS_MD}
              />
            </SkeletonGroup>
          </View>
        ) : scannerState === "denied" && permission ? (
          <View style={[styles.center, paddedBg]}>
            <View style={styles.permissionCard}>
              <Ionicons name="camera-outline" size={40} color={GLASS_PURPLE} />
              <Text style={styles.permissionTitle}>Camera access needed</Text>
              <Text style={styles.permissionBody}>
                SafeCordon uses the camera only to scan an invite QR code for a
                circle. Nothing is recorded or uploaded.
              </Text>
              {permission.canAskAgain ? (
                <GlassButton
                  variant="primary"
                  icon="camera-outline"
                  height={52}
                  radius={GLASS_RADIUS_MD}
                  onPress={() => void requestPermission()}
                  accessibilityLabel="Allow camera access"
                >
                  Allow camera
                </GlassButton>
              ) : (
                <Text style={styles.permissionBody}>
                  Camera access is off. You can enable it in system Settings, or
                  enter the invite code manually instead.
                </Text>
              )}
              <GlassButton
                variant="secondary"
                icon="key-outline"
                height={50}
                radius={GLASS_RADIUS_MD}
                onPress={handleEnterManually}
                accessibilityLabel="Enter code manually"
              >
                Enter code manually
              </GlassButton>
              <GlassButton
                variant="secondary"
                height={48}
                radius={GLASS_RADIUS_MD}
                onPress={handleClose}
                accessibilityLabel="Cancel"
              >
                Cancel
              </GlassButton>
            </View>
          </View>
        ) : (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleBarcodeScanned}
            />
            <TouchableOpacity
              style={[styles.closeButton, { top: insets.top + 12 }]}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Close scanner"
            >
              <Ionicons name="close" size={26} color={GLASS_INK_ON_PURPLE} />
            </TouchableOpacity>

            <View
              style={[styles.footer, { paddingBottom: insets.bottom + 20 }]}
            >
              <View style={styles.frame} />
              <Text style={styles.hint}>Point at a SafeCordon invite QR code</Text>
              {/* Reserve room for two error lines so showing the message never
                  pushes the scan frame and hint upward. */}
              <View style={styles.scanErrorSlot}>
                <Collapsible open={!!scanError}>
                  {scanError ? (
                    <Text style={styles.scanError}>{scanError}</Text>
                  ) : null}
                </Collapsible>
              </View>
            </View>
          </>
        )}
      </ContentSwap>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  darkBg: {
    backgroundColor: "#240047",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  permissionCard: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 24,
    gap: 14,
    alignItems: "stretch",
  },
  permissionTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#3A3A3E",
    textAlign: "center",
  },
  permissionBody: {
    fontSize: 15,
    color: "#6B6B73",
    lineHeight: 21,
    textAlign: "center",
  },
  skeletonCenter: {
    alignSelf: "center",
  },
  closeButton: {
    position: "absolute",
    left: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 24,
  },
  frame: {
    width: 240,
    height: 240,
    borderRadius: 20,
    borderWidth: 3,
    borderColor: "rgba(255, 255, 255, 0.85)",
  },
  hint: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK_ON_PURPLE,
    textAlign: "center",
  },
  scanErrorSlot: {
    minHeight: 38,
    alignSelf: "stretch",
    justifyContent: "flex-start",
  },
  scanError: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FDA4AF",
    textAlign: "center",
  },
});
