import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { createCircle } from "@/features/auth/services/auth";
import { useAuthStore } from "@/features/auth/store/authStore";
import { setCircleId } from "@/lib/db";
import {
  GlassButton,
  GlassTextField,
  KeyboardSafeView,
  SolidSurface,
  useKeyboardFocusScroll,
} from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RADIUS_MD,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { CircleIconPicker } from "../components/CircleIconPicker";
import { DEFAULT_CIRCLE_ICON, type CircleIcon } from "../constants/circleIcons";
import {
  CIRCLE_NAME_MAX_LENGTH,
  updateCircleIcon,
  validateCircleName,
} from "../services/circles";

export default function CreateCircleScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scheduleScroll = useKeyboardFocusScroll(scrollRef);
  const userId = useAuthStore((s) => s.userId);
  const setActiveCircleId = useAuthStore((s) => s.setActiveCircleId);

  const [name, setName] = useState("");
  const [icon, setIcon] = useState<CircleIcon>(DEFAULT_CIRCLE_ICON);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedName = name.trim();

  const handleCreate = async () => {
    if (creating) return;
    if (!userId) {
      setError("Please sign in again.");
      return;
    }

    let cleanName: string;
    try {
      cleanName = validateCircleName(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enter a valid circle name.");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const circle = await createCircle(cleanName);
      if (!circle?.id) {
        setError("Failed to create circle. Try again.");
        setCreating(false);
        return;
      }
      if (icon !== DEFAULT_CIRCLE_ICON) {
        await updateCircleIcon(circle.id, icon).catch(() => undefined);
      }
      await setCircleId(circle.id);
      setActiveCircleId(circle.id);
      // Same pattern as JoinCircleScreen: "/" redirects to a fresh map for this circle.
      router.replace("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create circle. Try again.");
      setCreating(false);
    }
  };

  return (
    <KeyboardSafeView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.cardInner}>
            {/* Live preview header */}
            <View style={styles.previewRow}>
              <View style={styles.previewBadge}>
                <Ionicons name={icon} size={28} color={GLASS_PURPLE} />
              </View>
              <View style={styles.previewText}>
                <Text style={styles.previewTitle} numberOfLines={1}>
                  {trimmedName || "New circle"}
                </Text>
                <Text style={styles.previewSub}>
                  Private map for family or close friends
                </Text>
              </View>
            </View>

            <GlassTextField
              label="Circle name"
              icon={icon}
              placeholder="e.g. Family, Road Trip"
              value={name}
              onChangeText={(text) => {
                setName(text);
                if (error) setError(null);
              }}
              maxLength={CIRCLE_NAME_MAX_LENGTH}
              autoCapitalize="words"
              autoFocus
              returnKeyType="done"
              onFocus={() => scheduleScroll("end")}
              onSubmitEditing={() => void handleCreate()}
            />

            <View style={styles.pickerSection}>
              <Text style={styles.label}>Choose an icon</Text>
              <CircleIconPicker
                value={icon}
                onSelect={setIcon}
                disabled={creating}
              />
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </View>
        </SolidSurface>

        <View style={styles.ctaWrap}>
          <GlassButton
            variant="primary"
            onPress={() => void handleCreate()}
            loading={creating}
            disabled={!trimmedName || creating}
            height={50}
            radius={GLASS_RADIUS_MD}
          >
            {creating ? "Creating…" : "Create circle"}
          </GlassButton>
        </View>
      </ScrollView>
    </KeyboardSafeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: 16,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 16,
    overflow: "hidden",
  },
  cardInner: {
    padding: 16,
    gap: 16,
  },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  previewBadge: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  previewText: {
    flex: 1,
    gap: 2,
  },
  previewTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
  },
  previewSub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
  },
  pickerSection: {
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  errorText: {
    fontSize: 13,
    fontWeight: "500",
    color: GLASS_RED,
  },
  ctaWrap: {
    marginHorizontal: 16,
  },
});
