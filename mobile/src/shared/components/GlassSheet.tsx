import { StyleSheet, TouchableWithoutFeedback, View, ViewProps } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useCallback, useEffect, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";
import { GlassSurface } from "./GlassSurface";

type GlassSheetProps = ViewProps & {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

export function GlassSheet({ visible, onClose, children, ...props }: GlassSheetProps) {
  const insets = useSafeAreaInsets();
  const [shouldRender, setShouldRender] = useState(visible);

  // Keep mounted while closing so the exit pass renders once.
  useEffect(() => {
    const id = setTimeout(() => {
      setShouldRender(visible);
    }, 0);
    return () => clearTimeout(id);
  }, [visible]);

  const handleBackdrop = useCallback(() => onClose(), [onClose]);

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      {/* Backdrop: dims the map and closes the sheet on tap-outside. */}
      <TouchableWithoutFeedback onPress={handleBackdrop}>
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>

      {/* True overlay: absolute-fill, pinned to the bottom edge. */}
      <View style={[styles.wrapper, ...(props.style ? [props.style] : [])]}>
        <StatusBar style="auto" />
        <View style={styles.safeArea}>
          <GlassSurface
            style={[glassSheet(), styles.card, { paddingBottom: insets.bottom }]}
          >
            {children}
          </GlassSurface>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.32)",
  },
  wrapper: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    pointerEvents: "box-none",
  },
  safeArea: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "transparent",
    pointerEvents: "box-none",
  },
  card: {
    width: "100%",
    maxHeight: "88%",
  },
});
