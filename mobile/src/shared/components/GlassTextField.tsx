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

type GlassTextFieldProps = ViewProps & TextInputProps & {
  /** Optional label shown above the field. Defaults to `placeholder` when omitted. */
  label?: string;
  /** Leading icon shown inside the field. */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Error message. When set, the field renders with the danger wash and the text appears below. */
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
    if (hasError) return "rgba(239, 68, 68, 0.08)";
    if (focused) return "#FFFFFF";
    return backgroundColor ?? "#F4F4F7";
  }, [hasError, focused, backgroundColor]);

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
        <Text style={[styles.label, focused && styles.labelFocused, hasError && styles.labelError]}>
          {labelText}
        </Text>
      )}
      <View
        style={[
          styles.field,
          {
            backgroundColor: wash,
            borderWidth: 1.5,
            borderColor: hasError
              ? "rgba(239, 68, 68, 0.6)"
              : focused
                ? GLASS_PURPLE
                : "transparent",
            shadowColor: "#000000",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.06,
            shadowRadius: 2,
            elevation: 1,
          },
        ]}
        accessibilityState={{ disabled: !editable }}
      >
        <View style={[styles.row, trailing ? styles.rowWithTrailing : null]}>
          {icon && (
            <Ionicons
              name={icon}
              size={iconSize}
              color={focused ? GLASS_PURPLE : GLASS_INK_MUTED}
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
      {hasError ? (
        <Text style={[styles.helper, styles.helperError]}>{error}</Text>
      ) : helper ? (
        <Text style={styles.helper}>{helper}</Text>
      ) : null}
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
  labelError: {
    color: GLASS_RED,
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
    fontWeight: "600",
  },
});
