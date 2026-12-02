import { StyleSheet, View, ViewStyle } from "react-native";
import { BlurTargetView } from "expo-blur";
import React, { createContext, useContext, useRef } from "react";

type GlassBlurTargetContextValue = {
  targetRef: React.RefObject<React.ElementRef<typeof View> | null>;
};

const GlassBlurTargetContext =
  createContext<GlassBlurTargetContextValue | null>(null);

/**
 * Holds the BlurTargetView ref so every GlassSurface in the overlay stack can
 * share a single capture target on Android 12+.
 *
 * The BlurTargetView (the capture target) must wrap ONLY the map layer, while
 * every GlassSurface overlay is a sibling child of this provider so it can
 * read the shared target ref via useGlassBlurTarget().
 *
 * Usage:
 *   <GlassBlurTarget background={<Map ... />} style={styles.mapFill}>
 *     <GlassIconButton ... />   <- shares the map as its blur target
 *     <GlassSheet ... />        <- shares the map as its blur target
 *   </GlassBlurTarget>
 *
 * Put this as high as reasonable (around the map + floating controls). If a
 * GlassSurface needs a different target, pass `blurTargetRef` directly.
 */
type GlassBlurTargetProps = {
  children: React.ReactNode;
  background: React.ReactNode;
  style?: ViewStyle;
};

export function GlassBlurTarget({
  children,
  background,
  style,
}: GlassBlurTargetProps) {
  const targetRef = useRef<React.ElementRef<typeof View> | null>(null);
  return (
    <View style={[StyleSheet.absoluteFill, ...(style ? [style] : [])]}>
      <BlurTargetView ref={targetRef} style={StyleSheet.absoluteFill}>
        {background}
      </BlurTargetView>
      <View style={StyleSheet.absoluteFill}>
        <GlassBlurTargetContext.Provider value={{ targetRef }}>
          {children}
        </GlassBlurTargetContext.Provider>
      </View>
    </View>
  );
}

export function useGlassBlurTarget(): React.RefObject<React.ElementRef<typeof View> | null> {
  const ctx = useContext(GlassBlurTargetContext);
  if (!ctx) {
    return { current: null };
  }
  return ctx.targetRef;
}
