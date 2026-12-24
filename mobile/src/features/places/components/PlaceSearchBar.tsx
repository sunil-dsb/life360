import React, { useEffect, useRef } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
} from "@/shared/theme/glass";
import { Presence } from "@/shared/components/Presence";
import type { PlaceSearchResult } from "../services/placeSearch";

const MIN_QUERY_LENGTH = 2;

type PlaceSearchBarProps = {
  value: string;
  active: boolean;
  results: PlaceSearchResult[];
  loading: boolean;
  error: string | null;
  hasSearched: boolean;
  maxListHeight: number;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onClear: () => void;
  onSubmit: () => void;
  onSelect: (result: PlaceSearchResult) => void;
};

/**
 * Floating map search bar + suggestions dropdown for wizard Step 1.
 * Flat inner rows (no per-row shadows) to match the redesigned places sheet.
 */
export function PlaceSearchBar({
  value,
  active,
  results,
  loading,
  error,
  hasSearched,
  maxListHeight,
  onChangeText,
  onFocus,
  onClear,
  onSubmit,
  onSelect,
}: PlaceSearchBarProps) {
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const trimmed = value.trim();
  const showPanel = active;
  const showHint = showPanel && trimmed.length < MIN_QUERY_LENGTH;
  const showLoading = showPanel && loading;
  const showError = showPanel && !loading && !!error;
  const showEmpty =
    showPanel && !loading && !error && hasSearched && results.length === 0;
  const showResults = showPanel && !loading && !error && results.length > 0;

  useEffect(() => {
    if (!active) inputRef.current?.blur();
  }, [active]);

  return (
    <View>
      <View style={styles.bar}>
        <Ionicons
          name="search-outline"
          size={19}
          color={GLASS_INK_MUTED}
          style={styles.searchIcon}
        />
        <TextInput
          ref={inputRef}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          onFocus={onFocus}
          onSubmitEditing={onSubmit}
          placeholder="Search a place or address"
          placeholderTextColor={GLASS_INK_MUTED}
          returnKeyType="search"
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={120}
          underlineColorAndroid="transparent"
          accessibilityLabel="Search for a place or address"
          selectionColor={GLASS_PURPLE}
        />
        <View style={styles.loadingSlot}>
          {showPanel && loading ? (
            <ActivityIndicator size="small" color={GLASS_PURPLE} />
          ) : null}
        </View>
        <View style={styles.clearSlot}>
          {value.length > 0 ? (
            <TouchableOpacity
              style={styles.clearButton}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={onClear}
            >
              <Ionicons
                name="close-circle"
                size={19}
                color={GLASS_INK_MUTED}
              />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      <Presence
        visible={showPanel}
        from="top"
        distance={8}
        duration={180}
        exitDuration={140}
        style={[styles.panel, { maxHeight: maxListHeight }]}
        pointerEvents={showPanel ? "auto" : "none"}
      >
        {showHint ? (
            <View style={styles.stateRow}>
              <Ionicons
                name="search-outline"
                size={17}
                color={GLASS_INK_MUTED}
                style={styles.stateIcon}
              />
              <Text style={styles.stateText}>
                Type at least 2 letters to search places and addresses.
              </Text>
            </View>
          ) : showLoading ? (
            <View style={styles.stateRow}>
              <ActivityIndicator size="small" color={GLASS_PURPLE} />
              <Text style={[styles.stateText, styles.stateTextWithSpinner]}>
                Searching places…
              </Text>
            </View>
          ) : showError ? (
            <View style={styles.stateRow}>
              <Ionicons
                name="alert-circle-outline"
                size={18}
                color={GLASS_RED}
                style={styles.stateIcon}
              />
              <Text style={[styles.stateText, styles.errorText]}>{error}</Text>
            </View>
          ) : showEmpty ? (
            <View style={styles.stateRow}>
              <Ionicons
                name="location-outline"
                size={18}
                color={GLASS_INK_MUTED}
                style={styles.stateIcon}
              />
              <Text style={styles.stateText}>
                No places found. Try a different name or address.
              </Text>
            </View>
          ) : showResults ? (
            <ScrollView
              key={results.map((result) => result.id).join("|")}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
              {results.map((result, index) => (
                <TouchableOpacity
                  key={result.id}
                  style={[
                    styles.resultRow,
                    index < results.length - 1 && styles.resultRowDivider,
                  ]}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={
                    result.addressLine
                      ? `${result.name}, ${result.addressLine}`
                      : result.name
                  }
                  onPress={() => onSelect(result)}
                >
                  <View style={styles.resultIconDisc}>
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color={GLASS_PURPLE}
                    />
                  </View>
                  <View style={styles.resultText}>
                    <Text style={styles.resultName} numberOfLines={1}>
                      {result.name}
                    </Text>
                    {result.addressLine ? (
                      <Text style={styles.resultAddress} numberOfLines={1}>
                        {result.addressLine}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={GLASS_INK_MUTED}
                  />
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
      </Presence>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 50,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 18,
    backgroundColor: "rgba(250, 249, 255, 0.96)",
    paddingHorizontal: 13,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.10,
    shadowRadius: 8,
    elevation: 4,
  },
  searchIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontWeight: "500",
    color: GLASS_INK,
    paddingVertical: 0,
    paddingHorizontal: 0,
    backgroundColor: "transparent",
    textAlignVertical: "center",
  },
  loadingSlot: {
    width: 24,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  clearSlot: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  clearButton: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  panel: {
    marginTop: 8,
    borderRadius: 18,
    backgroundColor: "rgba(249, 247, 255, 0.98)",
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 6,
  },
  stateRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  stateIcon: {
    marginRight: 8,
  },
  stateText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  stateTextWithSpinner: {
    marginLeft: 8,
  },
  errorText: {
    color: GLASS_RED,
    fontWeight: "600",
  },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: "transparent",
  },
  resultRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(107, 107, 115, 0.18)",
  },
  resultIconDisc: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    marginRight: 10,
  },
  resultText: {
    flex: 1,
    marginRight: 6,
  },
  resultName: {
    fontSize: 14.5,
    fontWeight: "700",
    color: GLASS_INK,
  },
  resultAddress: {
    fontSize: 12,
    lineHeight: 16,
    color: GLASS_INK_MUTED,
    marginTop: 1,
  },
});
