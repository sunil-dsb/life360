import { Platform, StyleSheet, Text, TextInput, TextInputProps, View, ViewProps } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import React, { useCallback, useMemo, useState } from "react";

import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  GLASS_RADIUS_MD,
} from "@/shared/theme/glass";
import { Collapsible } from "./Collapsible";

type GlassTextFieldProps = ViewProps & TextInputProps & {
  /** Optional label shown above the field. Defaults to `placeholder` when omitted. */
  label?: string;
  /** Leading icon shown inside the field. */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Error message. When set, the field highlights its border and displays the message below. */
  error?: string;
  /** Optional helper text shown below the field (replaced by error when an error is present). */
  helper?: string;
  /** Size of the leading icon. Defaults to 20. */
  iconSize?: number;
  /** Override the field's background color. */
  backgroundColor?: string;
  /** Fills the width of the container. */
  fullWidth?: boolean;
  /** Optional accessory rendered at the right end of the input row (e.g. Scan QR). */
  trailing?: React.ReactNode;
};

export function GlassTextField({
  label,
  icon,
  error,
  helper,
  iconSize = 20,
  backgroundColor,
  fullWidth = true,
  trailing,
  style,
  value,
  onChangeText,
  onFocus,
  onBlur,
  onSubmitEditing,
  returnKeyType,
  autoCapitalize,
  keyboardType,
  maxLength,
  editable = true,
  ...props
}: GlassTextFieldProps) {
  const [focused, setFocused] = useState(false);

  const hasError = !!error;
  const labelText = label ?? props.placeholder;

  const containerStyle = useMemo(
    () => [
      styles.container,
      fullWidth && { width: "100%" },
      ...(style ? [style] : []),
    ],
    [fullWidth, style],
  );

  const wash = useMemo(() => {
    if (hasError) return focused ? "#FFFFFF" : "#FEF2F2";
    if (focused) return "#FFFFFF";
    return backgroundColor ?? "#F4F4F7";
  }, [hasError, focused, backgroundColor]);

  const borderColor = hasError
    ? GLASS_RED
    : focused
      ? GLASS_PURPLE
      : "#E4E4EC";

  const inputStyle = useMemo(() => [
    styles.input,
    focused && { color: GLASS_INK },
  ], [focused]);

  const handleFocusIn = useCallback<NonNullable<TextInputProps["onFocus"]>>(
    (event) => {
      setFocused(true);
      onFocus?.(event);
    },
    [onFocus],
  );
  const handleFocusOut = useCallback<NonNullable<TextInputProps["onBlur"]>>(
    (event) => {
      setFocused(false);
      onBlur?.(event);
    },
    [onBlur],
  );

  return (
    <View style={containerStyle}>
      {labelText && (
        <Text style={[styles.label, focused && !hasError && styles.labelFocused]}>
          {labelText}
        </Text>
      )}
      <View
        style={[
          styles.field,
          {
            backgroundColor: wash,
            borderWidth: 1.5,
            borderColor,
          },
        ]}
        accessibilityState={{ disabled: !editable }}
      >
        <View style={[styles.row, trailing ? styles.rowWithTrailing : null]}>
          {icon && (
            <Ionicons
              name={icon}
              size={iconSize}
              color={hasError ? GLASS_RED : focused ? GLASS_PURPLE : GLASS_INK_MUTED}
              style={styles.icon}
            />
          )}
          <TextInput
            style={inputStyle}
            value={value ?? ""}
            onChangeText={onChangeText}
            onFocus={handleFocusIn}
            onBlur={handleFocusOut}
            onSubmitEditing={onSubmitEditing}
            returnKeyType={returnKeyType}
            autoCapitalize={autoCapitalize}
            keyboardType={keyboardType}
            maxLength={maxLength}
            editable={editable}
            selectTextOnFocus={false}
            placeholderTextColor={GLASS_INK_MUTED}
            underlineColorAndroid="transparent"
            {...(Platform.OS === "web" || Platform.OS === "ios"
              ? { autoCorrect: false, cursorColor: GLASS_PURPLE }
              : { selectionColor: GLASS_PURPLE })}
            {...props}
          />
          {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
        </View>
      </View>
      <Collapsible open={hasError || !!helper}>
        <Text style={[styles.helper, hasError && styles.helperError]}>
          {hasError ? error : helper}
        </Text>
      </Collapsible>
    </View>
  );
}

GlassTextField.displayName = "GlassTextField";

// Exported for reuse in unit tests / snapshot testing.
export const glassTextFieldTestID = "glass-text-field";

const styles = StyleSheet.create({
  container: {
    width: "100%",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
    marginBottom: 6,
    marginLeft: 2,
    letterSpacing: 0.2,
  },
  labelFocused: {
    color: GLASS_PURPLE,
  },
  field: {
    width: "100%",
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
    borderRadius: GLASS_RADIUS_MD,
  },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    paddingRight: 14,
  },
  rowWithTrailing: {
    paddingRight: 8,
  },
  trailing: {
    marginLeft: 6,
    flexShrink: 0,
  },
  icon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontSize: 16,
    color: GLASS_INK,
    paddingVertical: 0,
    paddingHorizontal: 0,
    backgroundColor: "transparent",
    textAlignVertical: "center",
  },
  helper: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
    marginTop: 4,
    marginLeft: 2,
    lineHeight: 16,
  },
  helperError: {
    color: GLASS_RED,
    fontWeight: "500",
  },
});
