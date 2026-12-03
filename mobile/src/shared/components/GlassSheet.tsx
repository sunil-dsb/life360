import { StyleSheet, TouchableWithoutFeedback, View, ViewProps, useWindowDimensions, Animated } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { glassSheet } from "@/shared/theme/glass";
import { GlassSurface } from "./GlassSurface";

type GlassSheetProps = ViewProps & {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

export function GlassSheet({ visible, onClose, children, ...props }: GlassSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [shouldRender, setShouldRender] = useState(visible);
  const anim = useMemo(() => new Animated.Value(0), []);
  const heightRef = useRef(0);
  const animatingRef = useRef(false);
  const closeRequestedRef = useRef(false);

  // Open: mount (deferred) + slide in. Close: slide out, then unmount once
  // the exit animation finishes so the exit pass renders once.
  useEffect(() => {
    if (visible) {
      closeRequestedRef.current = false;
      // Defer mount so re-opens animate in from scratch (matches original
      // setShouldRender(visible, 0) pattern, not flagged by set-state-in-effect).
      const renderId = setTimeout(() => setShouldRender(true), 0);
      Animated.timing(anim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }).start();
      return () => clearTimeout(renderId);
    }

    closeRequestedRef.current = true;
    animatingRef.current = true;
    Animated.timing(anim, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start(() => {
      animatingRef.current = false;
      if (closeRequestedRef.current) {
        setTimeout(() => setShouldRender(false), 0);
      }
    });
    return undefined;
  }, [visible, anim]);

  const handleBackdrop = useCallback(() => onClose(), [onClose]);

  const cardTranslateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [windowHeight, 0],
  });
  // The map stays at full brightness behind a sheet (matches Life360); the
  // backdrop only captures tap-outside, it does not dim or tint the map.
  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0],
  });

  if (!shouldRender) {
    return null;
  }

  return (
    <>
      {/* Backdrop: dims the map and closes the sheet on tap-outside. */}
      <TouchableWithoutFeedback onPress={handleBackdrop}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]} />
      </TouchableWithoutFeedback>

      {/* True overlay: absolute-fill, pinned to the bottom edge. */}
      <View style={[styles.wrapper, ...(props.style ? [props.style] : [])]}>
        <StatusBar style="dark" />
        <View style={styles.safeArea}>
          <Animated.View
            style={[
              styles.card,
              {
                transform: [{ translateY: cardTranslateY }],
                opacity: anim,
              },
              ...(props.style ? [props.style] : []),
            ]}
            onLayout={(e) => {
              heightRef.current = e.nativeEvent.layout.height;
            }}
          >
            <GlassSurface
              style={[glassSheet(), { paddingBottom: insets.bottom }]}
            >
              {children}
            </GlassSurface>
          </Animated.View>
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
    borderRadius: 0,
    overflow: "hidden",
  },
});
