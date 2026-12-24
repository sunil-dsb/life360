import { StatusBar } from "expo-status-bar";
import { Animated, Easing, Image, StyleSheet, Text, View } from "react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Same asset the native splash uses (app.json expo-splash-screen image), at the
// same 200dp width, so the mark never jumps when the native splash hands off.
import splashIcon from "../../../../assets/splash-icon.png";

const PIN_PURPLE = "#240047";
const MIN_DISPLAY_MS = 800; // never flash away on a fast boot
const FADE_OUT_MS = 300;

export default function BootSplash({
  onFinish,
  onLayout,
  isReady = false,
}: {
  onFinish: () => void;
  onLayout?: () => void;
  isReady?: boolean;
}) {
  const rippleScale = useMemo(() => new Animated.Value(0), []);
  const rippleOpacity = useMemo(() => new Animated.Value(1), []);
  const float = useMemo(() => new Animated.Value(0), []);
  const progress = useMemo(() => new Animated.Value(0), []);
  const contentOpacity = useMemo(() => new Animated.Value(0), []);
  const fadeOut = useMemo(() => new Animated.Value(0), []);
  const lastPctRef = useRef(0);

  const [pct, setPct] = useState(0);
  const minTimeReached = useRef(false);
  const completing = useRef(false);

  // Read the animated progress into state for the percentage label, throttled
  // to whole-percent steps that actually change on screen.
  useEffect(() => {
    const sub = progress.addListener(({ value }) => {
      const next = Math.round(value * 100);
      if (Math.abs(next - lastPctRef.current) >= 2) {
        lastPctRef.current = next;
        setPct(next);
      }
    });
    return () => progress.removeListener(sub);
  }, [progress]);

  const start = useCallback(() => {
    const animations: Animated.CompositeAnimation[] = [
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
      Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(rippleScale, {
              toValue: 1,
              duration: 1200,
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0,
              duration: 1200,
              useNativeDriver: true,
            }),
          ]),
          Animated.delay(600),
          Animated.parallel([
            Animated.timing(rippleScale, {
              toValue: 0,
              duration: 1,
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 1,
              duration: 1,
              useNativeDriver: true,
            }),
          ]),
          Animated.delay(600),
        ]),
        { iterations: -1 }
      ),
      // Wordmark/tagline fade in after the mark establishes.
      Animated.sequence([
        Animated.delay(400),
        Animated.timing(contentOpacity, {
          toValue: 1,
          duration: 500,
          useNativeDriver: true,
        }),
      ]),
    ];
    animations.forEach((animation) => animation.start());
    return () => animations.forEach((animation) => animation.stop());
  }, [float, rippleScale, rippleOpacity, contentOpacity]);

  // Ramp toward 90% while booting; snap to 100% once genuinely ready.
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: isReady ? 1 : 0.9,
      duration: isReady ? 400 : 2500,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, isReady]);

  const maybeComplete = useCallback(() => {
    if (completing.current) return;
    if (!isReady || !minTimeReached.current) return;
    completing.current = true;
    Animated.sequence([
      Animated.delay(250),
      Animated.timing(fadeOut, {
        toValue: 1,
        duration: FADE_OUT_MS,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) onFinish();
    });
  }, [isReady, fadeOut, onFinish]);

  useEffect(() => {
    const stop = start();
    const t = setTimeout(() => {
      minTimeReached.current = true;
      maybeComplete();
    }, MIN_DISPLAY_MS);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [start, maybeComplete]);

  useEffect(() => {
    if (isReady) maybeComplete();
  }, [isReady, maybeComplete]);

  const progressScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  return (
    <Animated.View
      style={[
        styles.root,
        { opacity: fadeOut.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) },
      ]}
    >
      <StatusBar style="light" />
      <View style={styles.center} onLayout={onLayout}>
        {/* Background tint rings */}
        <View style={styles.tintRing1} />
        <View style={styles.tintRing2} />

        {/* Expanding ripple rings behind the pin */}
        <Animated.View style={[styles.ripple, { transform: [{ scale: rippleScale }], opacity: rippleOpacity }]} />
        <Animated.View style={[styles.rippleInner, { transform: [{ scale: rippleScale }], opacity: rippleOpacity }]} />

        {/* Brand mark , same asset + size as the native splash */}
        <Animated.View style={[styles.markWrap, { transform: [{ translateY: float }] }]}>
          <Image source={splashIcon} style={styles.mark} resizeMode="contain" />
        </Animated.View>

        {/* Wordmark + tagline + loader (stacked below the pin) */}
        <Animated.View style={[styles.bottomBlock, { opacity: contentOpacity }]}>
          <View style={styles.wordmarkWrap}>
            <Text style={styles.wordmark}>SafeCordon</Text>
            <Text style={styles.tagline}>Keeping your circle close</Text>
          </View>
          <View style={styles.progressTrack}>
            <Animated.View
              style={[
                styles.progressFill,
                {
                  transform: [{ scaleX: progressScale }],
                },
              ]}
            />
          </View>
          <Text style={styles.pct}>{pct}%</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: PIN_PURPLE,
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
    backgroundColor: "rgba(255, 255, 255, 0.05)",
  },
  tintRing2: {
    position: "absolute",
    bottom: -140,
    right: -70,
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: "rgba(255, 255, 255, 0.03)",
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
  markWrap: {
    width: 200,
    height: 200,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: {
    width: 200,
    height: 200,
  },
  wordmarkWrap: {
    alignItems: "center",
    marginTop: 12,
  },
  wordmark: {
    fontSize: 40,
    fontWeight: "800",
    color: "#FFFFFF",
    letterSpacing: -0.5,
    textAlign: "center",
  },
  tagline: {
    fontSize: 13,
    color: "rgba(255, 255, 255, 0.75)",
    fontWeight: "600",
    letterSpacing: 1,
    marginTop: 6,
    textAlign: "center",
  },
  bottomBlock: {
    alignItems: "center",
    marginTop: 44,
  },
  progressTrack: {
    width: 200,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255, 255, 255, 0.18)",
    marginTop: 24,
    overflow: "hidden",
  },
  progressFill: {
    width: 200,
    height: 4,
    backgroundColor: "#FFFFFF",
    borderRadius: 2,
    transformOrigin: "left",
  },
  pct: {
    marginTop: 10,
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
    letterSpacing: 1,
  },
});

BootSplash.displayName = "BootSplash";
