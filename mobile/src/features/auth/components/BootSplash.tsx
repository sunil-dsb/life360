import { StatusBar } from "expo-status-bar";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useMemo } from "react";

import { GLASS_PURPLE, GLASS_GREEN } from "@/shared/theme/glass";
import {
  PIN_OUTER,
  PIN_RING,
  PIN_TAIL_HEIGHT,
  PIN_HEIGHT,
  PIN_RING_RADIUS,
  PIN_DISC_RADIUS,
} from "@/features/locations/components/MemberPin";

/** Deep purple disc colour shared with MemberPin. */
const PIN_PURPLE = "#240047";

export default function BootSplash({ onFinish }: { onFinish: () => void }) {
  const spin = useMemo(() => new Animated.Value(0), []);
  const rippleScale = useMemo(() => new Animated.Value(0), []);
  const rippleOpacity = useMemo(() => new Animated.Value(1), []);
  const float = useMemo(() => new Animated.Value(0), []);
  const progress = useMemo(() => new Animated.Value(0), []);

  const start = useCallback(() => {
    Animated.parallel([
      Animated.loop(
        Animated.timing(spin, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.linear),
          useNativeDriver: true,
        }),
        { iterations: -1 }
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
        { iterations: -1 }
      ),
      // Ripple rings expand behind the pin.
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
        { iterations: -1 }
      ),
      Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: 1500,
          useNativeDriver: false,
        }),
        { iterations: -1 }
      ),
    ]).start();
  }, [spin, float, rippleScale, rippleOpacity, progress]);

  useEffect(() => {
    start();
    // Keep the splash visible for a minimum time so it never blinks.
    const t = setTimeout(onFinish, 700);
    return () => clearTimeout(t);
  }, [start, onFinish]);

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <View style={styles.center}>
        {/* Background tint rings */}
        <View style={styles.tintRing1} />
        <View style={styles.tintRing2} />

        {/* Expanding ripple rings behind the pin */}
        <Animated.View style={[styles.ripple, { transform: [{ scale: rippleScale }], opacity: rippleOpacity }]} />
        <Animated.View style={[styles.rippleInner, { transform: [{ scale: rippleScale }], opacity: rippleOpacity }]} />

        {/* Teardrop pin */}
        <Animated.View style={[styles.pinWrap, { transform: [{ translateY: float }] }]}>
          {/* Thick white ring */}
          <View style={styles.ring}>
            {/* Purple disc */}
            <View style={styles.disc}>
              <Animated.View
                style={[
                  styles.mark,
                  { transform: [{ rotateZ: spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] },
                ]}
              >
                <Text style={styles.markText}>◐</Text>
              </Animated.View>
            </View>
            {/* Tail inside the ring so its shadow doesn't grey it out */}
            <View style={styles.tail} />
          </View>
        </Animated.View>

        {/* Wordmark */}
        <View style={styles.wordmarkWrap}>
          <Text style={styles.wordmark}>Life360</Text>
          <Text style={styles.tagline}>Keeping your circle close</Text>
        </View>

        {/* Slim progress bar */}
        <View style={styles.progressTrack}>
          <Animated.View style={[styles.progressFill, { width: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 70] }) }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  tintRing1: {
    position: "absolute",
    top: -120,
    left: -60,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: "rgba(124, 58, 237, 0.06)",
  },
  tintRing2: {
    position: "absolute",
    bottom: -140,
    right: -70,
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: "rgba(124, 58, 237, 0.04)",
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
  rippleInner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  pinWrap: {
    width: PIN_OUTER,
    height: PIN_HEIGHT,
    alignItems: "center",
    justifyContent: "flex-start",
    filter: [
      {
        dropShadow: {
          offsetX: 0,
          offsetY: 3,
          standardDeviation: 4,
          color: "rgba(0,0,0,0.28)",
        },
      },
    ],
  },
  tail: {
    position: "absolute",
    bottom: -(PIN_HEIGHT - PIN_OUTER),
    left: (PIN_OUTER - 24) / 2,
    width: 0,
    height: 0,
    borderLeftWidth: 12,
    borderRightWidth: 12,
    borderTopWidth: PIN_TAIL_HEIGHT,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#FFFFFF",
  },
  ring: {
    width: PIN_OUTER,
    height: PIN_OUTER,
    borderRadius: PIN_RING_RADIUS,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: PIN_OUTER - PIN_RING * 2,
    height: PIN_OUTER - PIN_RING * 2,
    borderRadius: PIN_DISC_RADIUS,
    backgroundColor: PIN_PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: {
    width: "52%",
    height: "52%",
    borderRadius: 999,
    backgroundColor: GLASS_GREEN,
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
    marginTop: 28,
    alignItems: "center",
  },
  wordmark: {
    fontSize: 40,
    fontWeight: "800",
    color: "#1A1A1E",
    letterSpacing: -0.5,
  },
  tagline: {
    fontSize: 13,
    color: GLASS_PURPLE,
    fontWeight: "600",
    letterSpacing: 1,
    marginTop: 6,
    textAlign: "center",
  },
  progressTrack: {
    width: 200,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    marginTop: 24,
    overflow: "hidden",
  },
  progressFill: {
    height: 4,
    backgroundColor: GLASS_PURPLE,
    borderRadius: 2,
  },
});

BootSplash.displayName = "BootSplash";
