import { StyleSheet, View, ViewStyle } from "react-native";
import React, { createContext, useContext, useRef } from "react";

type GlassBlurTargetContextValue = {
  targetRef: React.RefObject<React.ElementRef<typeof View> | null>;
};

const GlassBlurTargetContext =
  createContext<GlassBlurTargetContextValue | null>(null);

/**
 * Overlay host wrapping the map layer and its floating controls.
 *
 * Kept as a plain View stack (no native BlurTargetView capture) so MapLibre
 * and floating sheets animate smoothly on Android with crisp solid surfaces.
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
      <View ref={targetRef} style={StyleSheet.absoluteFill} collapsable={false}>
        {background}
      </View>
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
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
