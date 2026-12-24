import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useMemo, useState } from "react";
import {
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { APP_CONFIG } from "@/lib/config";
import { Collapsible, GlassButton, SolidSurface, showDialog } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";

type FaqItem = {
  id: string;
  question: string;
  answer: string;
};

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "location",
    question: "My location or a member's location is not updating",
    answer:
      "Check that location is on, location permission is set to Allow all the time, background sharing is enabled, and battery optimization is disabled for SafeCordon. Also confirm sharing is not paused for that member. Battery savers on some phones can delay background updates until the app is opened again.",
  },
  {
    id: "alerts",
    question: "Place alerts are late or missing",
    answer:
      "Place arrival and departure alerts are confirmed on the server after a short settle period, so they can take a couple of minutes. Make sure notifications are allowed on this device, place alerts are enabled in Notification settings, and quiet hours are not muting them.",
  },
  {
    id: "notifications",
    question: "I am not receiving notifications",
    answer:
      "Check that notifications are allowed in your phone settings and in SafeCordon. Also review quiet hours and alert toggles in Notification settings. Emergency SOS alerts are always delivered and ignore quiet hours.",
  },
  {
    id: "sharing",
    question: "How do I pause location sharing?",
    answer:
      "Turn off Share my location in Settings. This device stops sending updates and your circle sees a Sharing paused status with your last shared location. You can resume any time from Settings or the map banner.",
  },
  {
    id: "invites",
    question: "How do invites and QR codes work?",
    answer:
      "Open Circle settings to create or share an invite link, QR code, or code. Invites expire and can be revoked by an admin. To join, open the invite link or scan the QR code, or enter the code on the Join Circle screen.",
  },
  {
    id: "data",
    question: "How do I export or delete my data?",
    answer:
      "Open Settings to export a copy of your account and location data, or to delete your account permanently. Deleting your account also removes your profile, location history, contacts, notification settings, and devices.",
  },
  {
    id: "sos",
    question: "Is SOS a replacement for emergency services?",
    answer:
      "No. SOS alerts help you notify your circle quickly, but they depend on network connectivity, permissions, and device settings. In a real emergency, contact your local emergency services directly.",
  },
];

function appVersion(): string {
  return Constants.expoConfig?.version ?? "1.0.0";
}

function diagnosticsText(): string {
  const platformName =
    Platform.OS === "android" ? "Android" : Platform.OS === "ios" ? "iOS" : Platform.OS;
  const osVersion =
    Platform.Version != null ? `${platformName} ${Platform.Version}` : platformName;
  const deviceName = Constants.deviceName?.trim() || "Unknown device";
  const sdkVersion = Constants.expoConfig?.sdkVersion;
  return [
    "SafeCordon diagnostics",
    `App version: ${appVersion()}`,
    `Platform: ${osVersion}`,
    `Device: ${deviceName}`,
    sdkVersion ? `Expo SDK: ${sdkVersion}` : null,
    `Locale: ${Intl.DateTimeFormat().resolvedOptions().locale ?? "unknown"}`,
    `Timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone ?? "unknown"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export default function SupportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [openFaqId, setOpenFaqId] = useState<string | null>("location");
  const diagnostics = useMemo(() => diagnosticsText(), []);

  const handleEmailSupport = useCallback(async () => {
    const email = APP_CONFIG.supportEmail;
    const subject = `SafeCordon support (v${appVersion()})`;
    const body = [
      "Describe the issue here:",
      "",
      "",
      "---",
      diagnostics,
    ].join("\n");
    const url = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
    try {
      await Linking.openURL(url);
    } catch {
      showDialog({
        icon: "mail-outline",
        title: "Couldn't open email app",
        message: `Email us directly at ${email}.`,
        confirmLabel: "OK",
      });
    }
  }, [diagnostics]);

  const handleCopyDiagnostics = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(diagnostics);
      showDialog({
        tone: "success",
        icon: "checkmark-circle-outline",
        title: "Diagnostics copied",
        message: "Paste them into your email to help us troubleshoot faster.",
        confirmLabel: "OK",
      });
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Couldn't copy diagnostics",
        message: e instanceof Error ? e.message : "Please try again.",
        confirmLabel: "OK",
      });
    }
  }, [diagnostics]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        <Text style={styles.helperText}>
          Find quick answers to common issues or contact the SafeCordon team.
        </Text>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Quick help</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          {FAQ_ITEMS.map((item, index) => {
            const open = openFaqId === item.id;
            return (
              <View key={item.id}>
                {index > 0 && <View style={styles.divider} />}
                <TouchableOpacity
                  style={styles.faqHeader}
                  activeOpacity={0.75}
                  onPress={() => setOpenFaqId(open ? null : item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={item.question}
                >
                  <Text style={styles.faqQuestion}>{item.question}</Text>
                  <Ionicons
                    name={open ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={GLASS_INK_MUTED}
                  />
                </TouchableOpacity>
                <Collapsible open={open}>
                  {open ? (
                    <Text style={styles.faqAnswer}>{item.answer}</Text>
                  ) : null}
                </Collapsible>
              </View>
            );
          })}
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Helpful settings</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/notification-settings")}
            accessibilityRole="button"
            accessibilityLabel="Notification settings"
          >
            <View style={styles.navIconTile}>
              <Ionicons
                name="notifications-outline"
                size={19}
                color={GLASS_PURPLE}
              />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.navTitle}>Notification settings</Text>
              <Text style={styles.navSub}>
                Alerts, permissions &amp; quiet hours
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={GLASS_INK_MUTED}
            />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/emergency-contacts")}
            accessibilityRole="button"
            accessibilityLabel="Emergency contacts"
          >
            <View style={styles.navIconTile}>
              <Ionicons name="heart-outline" size={19} color={GLASS_PURPLE} />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.navTitle}>Emergency contacts</Text>
              <Text style={styles.navSub}>
                Manage people to reach in an emergency
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={GLASS_INK_MUTED}
            />
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.navRow}
            activeOpacity={0.75}
            onPress={() => router.push("/legal?section=privacy")}
            accessibilityRole="button"
            accessibilityLabel="Legal and privacy"
          >
            <View style={styles.navIconTile}>
              <Ionicons
                name="shield-checkmark-outline"
                size={19}
                color={GLASS_PURPLE}
              />
            </View>
            <View style={styles.navTextWrap}>
              <Text style={styles.navTitle}>Legal &amp; privacy</Text>
              <Text style={styles.navSub}>
                Privacy Policy &amp; Terms of Service
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={GLASS_INK_MUTED}
            />
          </TouchableOpacity>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Contact support</Text>
        </View>
        <SolidSurface style={styles.contactCard} washColor="#FFFFFF" shadowless>
          <View style={styles.contactHeader}>
            <View style={styles.contactIcon}>
              <Ionicons name="mail-outline" size={22} color={GLASS_PURPLE} />
            </View>
            <View style={styles.contactTextWrap}>
              <Text style={styles.contactTitle}>Still need help?</Text>
              <Text style={styles.contactDesc}>
                Email us at {APP_CONFIG.supportEmail}. We include your app and
                device diagnostics automatically so we can help faster.
              </Text>
            </View>
          </View>

          <View style={styles.contactActions}>
            <GlassButton
              icon="mail-outline"
              onPress={() => void handleEmailSupport()}
              accessibilityLabel="Email support"
              fullWidth
              height={48}
            >
              Email support
            </GlassButton>
            <GlassButton
              variant="secondary"
              icon="copy-outline"
              onPress={() => void handleCopyDiagnostics()}
              accessibilityLabel="Copy diagnostics"
              fullWidth
              height={46}
            >
              Copy diagnostics
            </GlassButton>
          </View>
        </SolidSurface>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    marginTop: 4,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 16,
  },
  faqHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  faqQuestion: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
    lineHeight: 19,
  },
  faqAnswer: {
    fontSize: 13,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 0,
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 12,
  },
  navIconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  navTextWrap: {
    flex: 1,
    gap: 2,
  },
  navTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
  },
  navSub: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  contactCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    gap: 14,
  },
  contactHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 11,
  },
  contactIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  contactTextWrap: {
    flex: 1,
    gap: 3,
  },
  contactTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  contactDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  contactActions: {
    gap: 9,
  },
});
