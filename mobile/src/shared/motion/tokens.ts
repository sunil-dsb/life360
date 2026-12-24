import { Easing } from "react-native-reanimated";

/**
 * Shared motion vocabulary. Every animation in the app should use these
 * values so durations, easing and spring feel stay consistent across screens.
 */
export const MOTION = {
  duration: {
    pressIn: 90,
    pressOut: 170,
    micro: 140,
    fast: 120,
    enter: 240,
    exit: 180,
    sheetIn: 280,
    sheetOut: 220,
    layout: 260,
    stagger: 30,
    maxTotalStagger: 150,
  },
  easing: {
    enter: Easing.out(Easing.cubic),
    exit: Easing.in(Easing.cubic),
    move: Easing.inOut(Easing.ease),
    linear: Easing.linear,
  },
  spring: {
    // Near critically damped: settles quickly with no visible overshoot.
    damping: 22,
    stiffness: 220,
    mass: 0.9,
  },
  distance: {
    sm: 8,
    md: 14,
    lg: 24,
  },
} as const;
