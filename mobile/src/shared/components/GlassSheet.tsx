import { StyleSheet, TouchableWithoutFeedback, View, ViewProps } from "react-native";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";

type GlassSheetProps = ViewProps & {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

export function GlassSheet({ visible, onClose, children, ...props }: GlassSheetProps) {
  const [shouldRender, setShouldRender] = useState(visible);

  // Defer unmount so the exit styles can apply for one render cycle.
  useEffect(() => {
    const id = setTimeout(() => {
      setShouldRender(visible);
    }, 0);
    return () => clearTimeout(id);
  }, [visible]);

  const handleBackdrop = useCallback(() => onClose(), [onClose]);

  const opacity = visible ? 1 : 0;
  const translateY = visible ? 0 : 100;

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      <TouchableWithoutFeedback onPress={handleBackdrop}>
        <View
          style={[
            styles.backdrop,
            { backgroundColor: "rgba(0, 0, 0, 0.32)", opacity },
          ]}
        />
      </TouchableWithoutFeedback>

      <View style={[styles.wrapper, { transform: [{ translateY }] }]}>
        <StatusBar style="auto" />
        <View style={styles.safeArea}>
          <View style={[glassSheet(), styles.card, ...(props.style ? [props.style] : [])]}>
            {children}
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  wrapper: {
    flex: 1,
    justifyContent: "flex-end",
  },
  safeArea: {
    flex: 1,
    backgroundColor: "transparent",
  },
  card: {
    ...glassSheet(),
    width: "100%",
    maxHeight: "90%",
  },
});
