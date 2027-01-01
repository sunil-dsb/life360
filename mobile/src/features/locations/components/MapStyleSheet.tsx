import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  MAP_STYLES,
  type MapStyleId,
  type MapStyleOption,
} from "@/lib/mapStyles";
import { ModalSheet } from "@/shared/components/ModalSheet";
import { SheetHeader } from "@/shared/components/SheetHeader";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
} from "@/shared/theme/glass";

type MapStyleSheetProps = {
  visible: boolean;
  selectedStyleId: MapStyleId;
  orientationLocked: boolean;
  onSelectStyle: (option: MapStyleOption) => void;
  onToggleOrientationLock: () => void;
  onClose: () => void;
};

/**
 * Modern bottom-sheet map style picker using bundled preview thumbnails.
 * Structured with a wrapping 4-column style grid and a dedicated controls card
 * so future styles (Terrain, 3D) or overlays (Traffic, Transit) drop in cleanly.
 */
export function MapStyleSheet({
  visible,
  selectedStyleId,
  orientationLocked,
  onSelectStyle,
  onToggleOrientationLock,
  onClose,
}: MapStyleSheetProps) {
  const insets = useSafeAreaInsets();

  return (
    <ModalSheet visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
        <SheetHeader
          leadingIcon="layers-outline"
          leadingColor={GLASS_PURPLE}
          title="Map style"
          onClose={onClose}
        />

        <View style={styles.body}>
          <Text style={styles.sectionLabel}>MAP TYPE</Text>
          <View style={styles.grid}>
            {MAP_STYLES.map((option) => {
              const active = option.id === selectedStyleId;
              return (
                <Pressable
                  key={option.id}
                  style={({ pressed }) => [
                    styles.tile,
                    pressed && styles.tilePressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected: active }}
                  onPress={() => onSelectStyle(option)}
                >
                  <View
                    style={[
                      styles.thumbRing,
                      active && styles.thumbRingActive,
                    ]}
                  >
                    <View style={styles.thumbFrame}>
                      <Image
                        source={option.preview}
                        style={styles.thumbImage}
                        resizeMode="cover"
                      />
                    </View>
                    {active ? (
                      <View style={styles.checkBadge}>
                        <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                      </View>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.tileLabel,
                      active && styles.tileLabelActive,
                    ]}
                    numberOfLines={1}
                  >
                    {option.shortLabel ?? option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, styles.controlsHeading]}>
            MAP CONTROLS
          </Text>
          <View style={styles.controlsCard}>
            <Pressable
              style={styles.controlRow}
              accessibilityRole="switch"
              accessibilityLabel="Lock map rotation and tilt"
              accessibilityState={{ checked: orientationLocked }}
              onPress={onToggleOrientationLock}
            >
              <View
                style={[
                  styles.controlIcon,
                  orientationLocked && styles.controlIconActive,
                ]}
              >
                <Ionicons
                  name={
                    orientationLocked
                      ? "lock-closed-outline"
                      : "lock-open-outline"
                  }
                  size={18}
                  color={orientationLocked ? GLASS_PURPLE : GLASS_INK_MUTED}
                />
              </View>
              <View style={styles.controlTextCol}>
                <Text style={styles.controlTitle}>Lock rotation &amp; tilt</Text>
                <Text style={styles.controlSubtitle}>
                  Keep north up and map flat
                </Text>
              </View>
              <Switch
                value={orientationLocked}
                onValueChange={onToggleOrientationLock}
                trackColor={{
                  false: "rgba(26, 26, 30, 0.25)",
                  true: GLASS_PURPLE,
                }}
                thumbColor="#FFFFFF"
              />
            </Pressable>
          </View>
        </View>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: "hidden",
  },
  body: {
    paddingHorizontal: 18,
    paddingTop: 2,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    color: GLASS_INK_MUTED,
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -5,
  },
  tile: {
    width: "25%",
    paddingHorizontal: 5,
    paddingBottom: 8,
    alignItems: "center",
  },
  tilePressed: {
    transform: [{ scale: 0.96 }],
  },
  thumbRing: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: 18,
    borderWidth: 2.5,
    borderColor: "transparent",
    padding: 2,
    position: "relative",
  },
  thumbRingActive: {
    borderColor: GLASS_PURPLE,
  },
  thumbFrame: {
    flex: 1,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#EFEBF7",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36, 0, 71, 0.10)",
  },
  thumbImage: {
    width: "100%",
    height: "100%",
  },
  checkBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: GLASS_PURPLE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  tileLabel: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    textAlign: "center",
  },
  tileLabelActive: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  controlsHeading: {
    marginTop: 14,
  },
  controlsCard: {
    backgroundColor: "#F6F4FA",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
  },
  controlIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  controlIconActive: {
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  controlTextCol: {
    flex: 1,
  },
  controlTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: GLASS_INK,
  },
  controlSubtitle: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
});
