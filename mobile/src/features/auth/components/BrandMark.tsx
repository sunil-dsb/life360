import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useMemo } from "react";

import {
  PIN_OUTER,
  PIN_TAIL_HEIGHT,
  PIN_RING,
  PIN_DISC_RADIUS,
} from "@/features/locations/components/MemberPin";
import { GLASS_GREEN, GLASS_PURPLE } from "@/shared/theme/glass";

/** Deep purple disc colour shared with MemberPin. */
const PIN_PURPLE = "#240047";

/** Container width keeps the mark centered and prevents layout shifts. */
const MARK_CONTAINER_WIDTH = 260;

type BrandMarkProps = {
  /** Compact variant used inside headers / onboarding title area. */
  compact?: boolean;
  /** Override wordmark text. Defaults to "Life360". */
  wordmark?: string;
  /** Override tagline text. Defaults to "Keeping your circle close". */
  tagline?: string;
  /** Wordmark font size. Defaults to 24 (compact) / 40 (full). */
  fontSize?: number;
  /** Tint-ring background color behind the pin. Defaults to purple tint. */
  tintColor?: string;
  /** Whether to animate the spinning mark and ripple. Defaults to true. */
  animate?: boolean;
};

export function BrandMark({
  compact = false,
  wordmark = "Life360",
  tagline = "Keeping your circle close",
  fontSize,
  tintColor = "rgba(124, 58, 237, 0.06)",
  animate = true,
}: BrandMarkProps) {
  const pinSize = compact ? 40 : PIN_OUTER;
  const haloSize = compact ? 64 : PIN_OUTER * 1.2;
  const tailHeight = compact ? 6 : PIN_TAIL_HEIGHT;
  const haloRadius = haloSize / 2;
  const discRadius = compact ? pinSize * 0.3 : PIN_DISC_RADIUS;
  const wordmarkSize = fontSize ?? (compact ? 24 : 40);
  const taglineSize = compact ? 11 : 13;
  const gap = compact ? 14 : 28;

  const spin = useMemo(() => new Animated.Value(0), []);
  const rippleScale = useMemo(() => new Animated.Value(0), []);
  const rippleOpacity = useMemo(() => new Animated.Value(1), []);
  const float = useMemo(() => new Animated.Value(0), []);

  const start = useCallback(() => {
    const animations: ReturnType<typeof Animated.loop>[] = [];

    if (animate) {
      animations.push(
        Animated.loop(
          Animated.timing(spin, {
            toValue: 1,
            duration: 1400,
            easing: Easing.inOut(Easing.linear),
            useNativeDriver: true,
          }),
          { iterations: -1 },
        ),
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
  }, [animate, spin, float, rippleScale, rippleOpacity]);

  useEffect(() => {
    start();
    return () => {
      spin.stopAnimation();
      float.stopAnimation();
      rippleScale.stopAnimation();
      rippleOpacity.stopAnimation();
    };
  }, [start, spin, float, rippleScale, rippleOpacity]);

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
            { transform: [{ scale: rippleScale }], opacity: rippleOpacity },
          ]}
        />
      )}

      {/* Pin: white ring → purple disc → green spinning mark → tail */}
      <Animated.View
        style={[
          styles.pinWrap,
          { width: pinSize, height: pinSize + tailHeight },
          { transform: [{ translateY: float }] },
        ]}
      >
        <View
          style={[
            styles.tail,
            {
              width: 0,
              height: 0,
              borderLeftWidth: pinSize / 4,
              borderRightWidth: pinSize / 4,
              borderTopWidth: tailHeight,
              borderLeftColor: "transparent",
              borderRightColor: "transparent",
              borderTopColor: "#FFFFFF",
            },
          ]}
        />
        <View
          style={[
            styles.ring,
            {
              width: haloSize * 0.7,
              height: haloSize * 0.7,
              borderRadius: haloRadius * 0.7,
              backgroundColor: "#FFFFFF",
              alignSelf: "center",
            },
          ]}
        />
        <View
          style={[
            styles.disc,
            {
              width: pinSize - PIN_RING * 2,
              height: pinSize - PIN_RING * 2,
              borderRadius: discRadius,
              backgroundColor: PIN_PURPLE,
              alignSelf: "center",
            },
          ]}
        >
          <Animated.View
            style={[
              styles.mark,
              {
                width: "52%",
                height: "52%",
                borderRadius: 999,
                backgroundColor: GLASS_GREEN,
                alignSelf: "center",
                transform: [
                  {
                    rotateZ: spin.interpolate({
                      inputRange: [0, 1],
                      outputRange: ["0deg", "360deg"],
                    }),
                  },
                ],
              },
            ]}
          >
            <Text style={styles.markText}>◐</Text>
          </Animated.View>
        </View>
      </Animated.View>

      <View style={[styles.wordmarkWrap, { marginTop: gap }]}>
        <Text style={[styles.wordmark, { fontSize: wordmarkSize }]}>{wordmark}</Text>
        <Text style={[styles.tagline, { fontSize: taglineSize }]}>{tagline}</Text>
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
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  pinWrap: {
    alignItems: "center",
    justifyContent: "flex-start",
  },
  tail: {
    position: "absolute",
    bottom: 0,
  },
  ring: {
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 5,
    elevation: 8,
  },
  disc: {
    alignItems: "center",
    justifyContent: "center",
  },
  mark: {
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 4,
  },
  markText: {
    color: "#FFFFFF",
    fontSize: 18,
    lineHeight: 22,
    textAlign: "center",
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
});
