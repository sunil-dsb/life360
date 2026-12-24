import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useRef, useState } from "react";
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassButton, showDialog } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { getLegalDocument, getLegalHostedUrl } from "../constants/legalContent";

type LegalSectionKey = "privacy" | "terms";

export default function LegalScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ section?: string | string[] }>();
  const rawSection = Array.isArray(params.section)
    ? params.section[0]
    : params.section;
  const [section, setSection] = useState<LegalSectionKey>(
    rawSection === "terms" ? "terms" : "privacy"
  );
  const scrollRef = useRef<ScrollViewInstance>(null);

  const selectSection = useCallback((next: LegalSectionKey) => {
    setSection((current) => {
      if (current === next) return current;
      // A new document starts at the top instead of inheriting scroll offset.
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return next;
    });
  }, []);

  const document = getLegalDocument(section);
  const hostedUrl = getLegalHostedUrl(section);

  const handleOpenHosted = useCallback(async () => {
    if (!hostedUrl) return;
    try {
      await Linking.openURL(hostedUrl);
    } catch {
      showDialog({
        icon: "globe-outline",
        title: "Couldn't open link",
        message: "Please check your connection and try again.",
        confirmLabel: "OK",
      });
    }
  }, [hostedUrl]);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerTitle: document.title }} />
      <StatusBar style="dark" />
      <View style={styles.tabsWrap}>
        <View style={styles.tabs}>
          <TouchableOpacity
            style={[
              styles.tab,
              section === "privacy" && styles.tabActive,
            ]}
            activeOpacity={0.75}
            onPress={() => selectSection("privacy")}
            accessibilityRole="button"
            accessibilityState={{ selected: section === "privacy" }}
            accessibilityLabel="Privacy Policy"
          >
            <Text
              style={[
                styles.tabText,
                section === "privacy" && styles.tabTextActive,
              ]}
            >
              Privacy Policy
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, section === "terms" && styles.tabActive]}
            activeOpacity={0.75}
            onPress={() => selectSection("terms")}
            accessibilityRole="button"
            accessibilityState={{ selected: section === "terms" }}
            accessibilityLabel="Terms of Service"
          >
            <Text
              style={[
                styles.tabText,
                section === "terms" && styles.tabTextActive,
              ]}
            >
              Terms of Service
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        <View style={styles.updatedRow}>
          <Ionicons name="time-outline" size={14} color={GLASS_INK_MUTED} />
          <Text style={styles.updatedText}>
            Last updated {document.lastUpdated}
          </Text>
        </View>

        <View style={styles.document}>
          {document.sections.map((sec) => (
            <View key={sec.heading} style={styles.section}>
              <Text style={styles.heading}>{sec.heading}</Text>
              {sec.paragraphs?.map((paragraph) => (
                <Text key={paragraph} style={styles.paragraph}>
                  {paragraph}
                </Text>
              ))}
              {sec.bullets?.map((bullet) => (
                <View key={bullet} style={styles.bulletRow}>
                  <View style={styles.bulletDot} />
                  <Text style={styles.bulletText}>{bullet}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>

        {hostedUrl ? (
          <View style={styles.hostedWrap}>
            <GlassButton
              variant="secondary"
              icon="open-outline"
              onPress={() => void handleOpenHosted()}
              accessibilityLabel={`Open hosted ${document.title}`}
            >
              {`Open hosted ${document.title}`}
            </GlassButton>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  tabsWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  tabs: {
    flexDirection: "row",
    padding: 4,
    borderRadius: 14,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    gap: 4,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    borderRadius: 11,
  },
  tabActive: {
    backgroundColor: GLASS_PURPLE,
  },
  tabText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  tabTextActive: {
    color: "#FFFFFF",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  updatedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 12,
  },
  updatedText: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  document: {
    gap: 18,
  },
  section: {
    gap: 7,
  },
  heading: {
    fontSize: 16,
    fontWeight: "700",
    color: GLASS_INK,
  },
  paragraph: {
    fontSize: 14,
    lineHeight: 21,
    color: GLASS_INK_MUTED,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
  },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: GLASS_PURPLE,
    marginTop: 8,
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 21,
    color: GLASS_INK_MUTED,
  },
  hostedWrap: {
    marginTop: 22,
  },
});
