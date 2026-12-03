import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";

import { GlassIconButton } from "./GlassIconButton";
import { GLASS_INK, GLASS_PURPLE } from "@/shared/theme/glass";

type SheetHeaderProps = {
  onClose: () => void;
  leadingIcon?: keyof typeof Ionicons.glyphMap;
  leadingColor?: string;
  title: string;
  showDragHandle?: boolean;
};

export function SheetHeader({
  onClose,
  leadingIcon,
  leadingColor = GLASS_PURPLE,
  title,
  showDragHandle = false,
}: SheetHeaderProps) {
  return (
    <View style={showDragHandle ? styles.wrapWithHandle : undefined}>
      {showDragHandle ? <View style={styles.dragHandle} /> : null}
      <View style={styles.container}>
        {leadingIcon ? (
          <Ionicons name={leadingIcon} size={22} color={leadingColor} />
        ) : (
          <View style={styles.iconSpacer} />
        )}
        <Text style={styles.title}>{title}</Text>
        <GlassIconButton
          icon="close-outline"
          size={20}
          tint={GLASS_INK}
          buttonSize={40}
          wash="none"
          accessibilityLabel="Close"
          onPress={onClose}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapWithHandle: {
    paddingTop: 8,
  },
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  iconSpacer: {
    width: 44,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  dragHandle: {
    width: 36,
    height: 5,
    backgroundColor: "#CBD5E1",
    borderRadius: 3,
    alignSelf: "center",
    marginBottom: 2,
  },
});
