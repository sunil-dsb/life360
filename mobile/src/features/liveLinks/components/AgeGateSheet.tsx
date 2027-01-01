import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassButton, GlassTextField, ModalSheet } from "@/shared/components";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_PURPLE_DARK,
  GLASS_RED,
} from "@/shared/theme/glass";
import {
  MONTH_OPTIONS,
  validateBirthMonthYear,
} from "../utils/liveLinkPolicy";

interface AgeGateSheetProps {
  visible: boolean;
  submitting: boolean;
  serverError: string | null;
  onSubmit: (birthYear: number, birthMonth: number) => void;
  onClose: () => void;
}

/**
 * Neutral birth month + year prompt (intentionally avoids saying "18+ only" on
 * the picker itself so users enter their real birth month and year).
 * Server-locked once saved.
 */
export function AgeGateSheet({
  visible,
  submitting,
  serverError,
  onSubmit,
  onClose,
}: AgeGateSheetProps) {
  const insets = useSafeAreaInsets();
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [yearText, setYearText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const errorText = localError ?? serverError;

  const handleSave = () => {
    const check = validateBirthMonthYear(yearText, selectedMonth);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    setLocalError(null);
    onSubmit(check.birthYear, check.birthMonth);
  };

  return (
    <ModalSheet visible={visible} onClose={onClose}>
      <View style={[styles.body, { paddingBottom: 24 + insets.bottom }]}>
        <View style={styles.handleWrap}>
          <View style={styles.handle} />
        </View>

        <View style={styles.headerRow}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>Enter your birth month &amp; year</Text>
            <Text style={styles.subtitle}>
              We use this to apply the right safety settings for your account. Once saved, it cannot be changed in the app.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close birth date prompt"
            hitSlop={10}
            style={styles.closeBtn}
            onPress={onClose}
            disabled={submitting}
          >
            <Ionicons name="close" size={20} color={GLASS_INK} />
          </TouchableOpacity>
        </View>

        <Text style={styles.fieldLabel}>Month</Text>
        <View style={styles.monthGrid}>
          {MONTH_OPTIONS.map((m) => {
            const active = selectedMonth === m.value;
            return (
              <TouchableOpacity
                key={m.value}
                style={[styles.monthChip, active && styles.monthChipActive]}
                onPress={() => {
                  setSelectedMonth(m.value);
                  setLocalError(null);
                }}
                activeOpacity={0.75}
                disabled={submitting}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={m.label}
              >
                <Text
                  style={[
                    styles.monthChipText,
                    active && styles.monthChipTextActive,
                  ]}
                >
                  {m.shortLabel}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.fieldLabel, { marginTop: 14 }]}>Year</Text>
        <GlassTextField
          value={yearText}
          onChangeText={(next) => {
            setYearText(next.replace(/[^0-9]/g, "").slice(0, 4));
            setLocalError(null);
          }}
          placeholder="YYYY (e.g. 1998)"
          keyboardType="number-pad"
          maxLength={4}
          editable={!submitting}
          accessibilityLabel="Birth year"
        />

        {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

        <View style={styles.actions}>
          <GlassButton
            variant="primary"
            loading={submitting}
            disabled={submitting}
            onPress={handleSave}
            style={styles.primaryBtn}
          >
            {submitting ? "Saving..." : "Continue"}
          </GlassButton>
        </View>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  handleWrap: {
    alignItems: "center",
    paddingBottom: 10,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(36, 0, 71, 0.16)",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 16,
  },
  headerTextWrap: {
    flex: 1,
  },
  title: {
    fontSize: 19,
    fontWeight: "700",
    color: GLASS_PURPLE_DARK,
  },
  subtitle: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 8,
  },
  monthGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  monthChip: {
    width: "22.5%",
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(36, 0, 71, 0.05)",
    alignItems: "center",
    justifyContent: "center",
  },
  monthChipActive: {
    backgroundColor: GLASS_PURPLE,
  },
  monthChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  monthChipTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  errorText: {
    marginTop: 10,
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_RED,
  },
  actions: {
    marginTop: 18,
    position: "relative",
    justifyContent: "center",
  },
  primaryBtn: {
    width: "100%",
  },
});
