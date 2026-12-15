import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import {
  Svg,
  Rect,
  Circle,
  Polygon,
  Path,
  Defs,
  RadialGradient,
  LinearGradient,
  Stop,
  G as SvgGroup,
} from "react-native-svg";
import React, { useCallback, useEffect, useMemo } from "react";

import {
  PIN_OUTER,
  PIN_TAIL_HEIGHT,
  PIN_RING,
} from "@/features/locations/components/MemberPin";
import { GLASS_PURPLE } from "@/shared/theme/glass";

/** Deep purple disc colour shared with MemberPin. */
const PIN_PURPLE = "#240047";

/** Container width keeps the mark centered and prevents layout shifts. */
const MARK_CONTAINER_WIDTH = 260;

/** Local canvas the pin geometry is authored on (mirrors assets/brand/pin.svg). */
const PIN_LOCAL_W = 68;
const PIN_LOCAL_H = 75;
const DISC_LOCAL_INSET = PIN_RING; // 3
const DISC_LOCAL_SIZE = PIN_LOCAL_W - DISC_LOCAL_INSET * 2; // 62

type BrandMarkProps = {
  /** Compact variant used inside headers / onboarding title area. */
  compact?: boolean;
  /** Override wordmark text. Defaults to "SafeCordon". */
  wordmark?: string;
  /** Override tagline text. Defaults to "Keeping your circle close". */
  tagline?: string;
  /** Wordmark font size. Defaults to 24 (compact) / 40 (full). */
  fontSize?: number;
  /** Tint-ring background color behind the pin. Defaults to purple tint. */
  tintColor?: string;
  /** Whether to animate the spinning mark and ripple. Defaults to true. */
  animate?: boolean;
  /** Render wordmark/tagline for dark backgrounds. Defaults to false. */
  onDark?: boolean;
};

export function BrandMark({
  compact = false,
  wordmark = "SafeCordon",
  tagline = "Keeping your circle close",
  fontSize,
  tintColor = "rgba(124, 58, 237, 0.06)",
  animate = true,
  onDark = false,
}: BrandMarkProps) {
  const pinSize = compact ? 40 : PIN_OUTER;
  const haloSize = compact ? 64 : PIN_OUTER * 1.2;
  const tailHeight = compact ? 6 : PIN_TAIL_HEIGHT;
  const haloRadius = haloSize / 2;
  const wordmarkSize = fontSize ?? (compact ? 24 : 40);
  const taglineSize = compact ? 11 : 13;
  const gap = compact ? 20 : 28;

  const rippleScale = useMemo(() => new Animated.Value(0), []);
  const rippleOpacity = useMemo(() => new Animated.Value(1), []);
  const float = useMemo(() => new Animated.Value(0), []);

  const start = useCallback(() => {
    const animations: ReturnType<typeof Animated.loop>[] = [];

    if (animate) {
      animations.push(
        Animated.loop(
          Animated.sequence([
            Animated.timing(float, {
              toValue: -6,
              duration: 1600,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(float, {
              toValue: 0,
              duration: 1600,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ]),
          { iterations: -1 },
        ),
        Animated.loop(
          Animated.sequence([
            Animated.parallel([
              Animated.timing(rippleScale, {
                toValue: 1,
                duration: 1200,
                useNativeDriver: false,
              }),
              Animated.timing(rippleOpacity, {
                toValue: 0,
                duration: 1200,
                useNativeDriver: false,
              }),
            ]),
            Animated.delay(600),
            Animated.parallel([
              Animated.timing(rippleScale, {
                toValue: 0,
                duration: 1,
                useNativeDriver: false,
              }),
              Animated.timing(rippleOpacity, {
                toValue: 1,
                duration: 1,
                useNativeDriver: false,
              }),
            ]),
            Animated.delay(600),
          ]),
          { iterations: -1 },
        ),
      );
    }

    Animated.parallel(animations).start();
  }, [animate, float, rippleScale, rippleOpacity]);

  useEffect(() => {
    start();
    return () => {
      float.stopAnimation();
      rippleScale.stopAnimation();
      rippleOpacity.stopAnimation();
    };
  }, [start, float, rippleScale, rippleOpacity]);

  return (
    <View style={[styles.root, { width: MARK_CONTAINER_WIDTH }]}>
      {/* Subtle halo behind the pin */}
      <View
        style={[
          styles.halo,
          {
            width: haloSize,
            height: haloSize,
            borderRadius: haloRadius,
            backgroundColor: tintColor,
            alignSelf: "center",
          },
        ]}
      />
      {animate && (
        <Animated.View
          style={[
            styles.ripple,
            { width: haloSize, height: haloSize },
            { transform: [{ scale: rippleScale }], opacity: rippleOpacity },
          ]}
        />
      )}

      {/* Pin: white ring → purple disc → green spinning globe → white tail */}
      <Animated.View
        style={[
          styles.pinWrap,
          { width: pinSize, height: pinSize + tailHeight },
          { transform: [{ translateY: float }] },
        ]}
      >
        <Svg
          width={pinSize}
          height={pinSize + tailHeight}
          viewBox={`0 0 ${PIN_LOCAL_W} ${PIN_LOCAL_H}`}
        >
          <Defs>
            <LinearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" />
              <Stop offset="1" stopColor="#EFE9FA" />
            </LinearGradient>
            <RadialGradient id="disc" cx="0.32" cy="0.22" r="0.95">
              <Stop offset="0" stopColor="#3D0070" />
              <Stop offset="0.55" stopColor="#240047" />
              <Stop offset="1" stopColor="#14002A" />
            </RadialGradient>
            <RadialGradient id="globe" cx="0.35" cy="0.28" r="0.8">
              <Stop offset="0" stopColor="#3EE0A0" />
              <Stop offset="0.55" stopColor="#10B981" />
              <Stop offset="1" stopColor="#0B8A61" />
            </RadialGradient>
          </Defs>

          {/* Tail */}
          <Polygon points="22,65 46,65 34,75" fill="#FFFFFF" />

          {/* White ring */}
          <Rect
            x="0"
            y="0"
            width={PIN_LOCAL_W}
            height={PIN_LOCAL_W}
            rx={PIN_LOCAL_W * 0.4}
            fill="url(#ring)"
          />

          {/* Purple disc */}
          <Rect
            x={DISC_LOCAL_INSET}
            y={DISC_LOCAL_INSET}
            width={DISC_LOCAL_SIZE}
            height={DISC_LOCAL_SIZE}
            rx={24.2}
            fill="url(#disc)"
          />

          {/* Spinning green globe with white highlight */}
          <SvgGroup>
            <Circle cx="34" cy="34" r="16.12" fill="url(#globe)" />
            <Circle
              cx="34"
              cy="34"
              r="12.4"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2.2}
              opacity={0.95}
            />
            <Path
              d="M34 21.6 A12.4 12.4 0 0 0 34 46.4 Z"
              fill="#FFFFFF"
              opacity={0.95}
            />
          </SvgGroup>
        </Svg>
      </Animated.View>

      <View style={[styles.wordmarkWrap, { marginTop: gap }]}>
        <Text
          style={[
            styles.wordmark,
            { fontSize: wordmarkSize },
            onDark && styles.wordmarkOnDark,
          ]}
        >
          {wordmark}
        </Text>
        <Text
          style={[
            styles.tagline,
            { fontSize: taglineSize },
            onDark && styles.taglineOnDark,
          ]}
        >
          {tagline}
        </Text>
      </View>
    </View>
  );
}

BrandMark.displayName = "BrandMark";

const styles = StyleSheet.create({
  root: {
    alignItems: "center",
  },
  halo: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  ripple: {
    position: "absolute",
    top: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  pinWrap: {
    alignItems: "center",
    justifyContent: "flex-start",
  },
  wordmarkWrap: {
    alignItems: "center",
  },
  wordmark: {
    fontWeight: "800",
    color: "#1A1A1E",
    letterSpacing: -0.5,
    textAlign: "center",
  },
  tagline: {
    fontWeight: "600",
    color: GLASS_PURPLE,
    letterSpacing: 1,
    marginTop: 6,
    textAlign: "center",
  },
  wordmarkOnDark: {
    color: "#FFFFFF",
  },
  taglineOnDark: {
    color: "rgba(255, 255, 255, 0.78)",
  },
});
