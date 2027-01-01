import React from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";

import { ProfileAvatar } from "@/features/settings/components/ProfileAvatar";
import type { MemberLocation } from "../../types";
import { HISTORY_COLORS } from "../theme";

type HistoryMemberDropdownProps = {
  visible: boolean;
  members: MemberLocation[];
  selectedUserId: string | null;
  onSelect: (userId: string) => void;
  onClose: () => void;
};

/**
 * Anchored dropdown for switching which circle member's history is shown.
 * Rendered in a transparent modal so it sits above the map and bottom sheet
 * and handles the Android back button.
 */
export function HistoryMemberDropdown({
  visible,
  members,
  selectedUserId,
  onSelect,
  onClose,
}: HistoryMemberDropdownProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const panelWidth = Math.min(300, windowWidth - 24);
  const listMaxHeight = Math.max(100, Math.min(320, windowHeight - insets.top - 140));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close member menu"
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.panel,
            {
              top: insets.top + 58,
              left: 12,
              width: panelWidth,
            },
          ]}
        >
          <Text style={styles.heading}>Location history</Text>
          <Text style={styles.subheading}>Choose a member</Text>
          <ScrollView
            style={{ maxHeight: listMaxHeight }}
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
            {members.map((member) => {
              const name = member.displayName?.trim() || "Member";
              const selected = member.userId === selectedUserId;
              return (
                <Pressable
                  key={member.userId}
                  accessibilityRole="button"
                  accessibilityLabel={`${name}${selected ? ", selected" : ""}`}
                  accessibilityState={{ selected }}
                  onPress={() => onSelect(member.userId)}
                  style={({ pressed }) => [
                    styles.row,
                    selected && styles.rowSelected,
                    pressed && !selected && styles.rowPressed,
                  ]}
                >
                  <ProfileAvatar
                    uri={member.avatarUrl ?? null}
                    name={name}
                    size={32}
                  />
                  <Text style={[styles.name, selected && styles.nameSelected]} numberOfLines={1}>
                    {name}
                  </Text>
                  {selected ? (
                    <Ionicons name="checkmark" size={18} color={HISTORY_COLORS.accent} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  panel: {
    position: "absolute",
    paddingHorizontal: 8,
    paddingTop: 12,
    paddingBottom: 8,
    borderRadius: 20,
    backgroundColor: HISTORY_COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HISTORY_COLORS.hairline,
    shadowColor: "#1B0B3A",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 12,
  },
  heading: {
    paddingHorizontal: 8,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "700",
    color: HISTORY_COLORS.ink,
    letterSpacing: -0.1,
  },
  subheading: {
    paddingHorizontal: 8,
    marginTop: 1,
    marginBottom: 6,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "500",
    color: HISTORY_COLORS.muted,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 13,
  },
  rowSelected: {
    backgroundColor: HISTORY_COLORS.accentWash,
  },
  rowPressed: {
    backgroundColor: HISTORY_COLORS.surfaceMuted,
  },
  name: {
    flex: 1,
    fontSize: 15,
    lineHeight: 19,
    fontWeight: "600",
    color: HISTORY_COLORS.ink,
  },
  nameSelected: {
    color: HISTORY_COLORS.accentDark,
    fontWeight: "700",
  },
});
