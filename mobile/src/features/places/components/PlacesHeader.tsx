import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { GlassSurface } from "@/shared/components";
import { GLASS_INK, GLASS_INK_MUTED } from "@/shared/theme/glass";

/** Fixed height of the compact header bar, used to position the search bar. */
export const PLACES_HEADER_HEIGHT = 60;

type PlacesHeaderProps = {
  top: number;
  title: string;
  subtitle?: string;
  showBack: boolean;
  onBack?: () => void;
  backAccessibilityLabel?: string;
  onCancel?: () => void;
  cancelAccessibilityLabel?: string;
};

/**
 * Single compact frosted header bar for the Places screen: back chevron when
 * available, left-aligned title + subtitle, and a quiet text Cancel action
 * during the add/edit wizard. Step 1 intentionally has no close button so the
 * Cancel text is the only exit.
 */
export function PlacesHeader({
  top,
  title,
  subtitle,
  showBack,
  onBack,
  backAccessibilityLabel = "Go back",
  onCancel,
  cancelAccessibilityLabel = "Cancel",
}: PlacesHeaderProps) {
  return (
    <View style={[styles.wrap, { top }]} pointerEvents="box-none">
      <GlassSurface
        style={styles.bar}
        washColor="rgba(247, 245, 255, 0.93)"
        intensity={45}
      >
        {showBack ? (
          <TouchableOpacity
            style={styles.backButton}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={backAccessibilityLabel}
            hitSlop={8}
            onPress={onBack}
          >
            <Ionicons name="chevron-back" size={22} color={GLASS_INK} />
          </TouchableOpacity>
        ) : null}
        <View style={styles.textColumn}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {onCancel ? (
          <TouchableOpacity
            style={styles.cancelButton}
            activeOpacity={0.65}
            accessibilityRole="button"
            accessibilityLabel={cancelAccessibilityLabel}
            hitSlop={8}
            onPress={onCancel}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        ) : null}
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 14,
    right: 14,
    zIndex: 30,
  },
  bar: {
    height: PLACES_HEADER_HEIGHT,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    backgroundColor: "rgba(247, 245, 255, 0.93)",
    shadowOpacity: 0.10,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  textColumn: {
    flex: 1,
    justifyContent: "center",
    paddingLeft: 4,
  },
  title: {
    fontSize: 16,
    fontWeight: "800",
    color: GLASS_INK,
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 11.5,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
  cancelButton: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginLeft: 8,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
});
