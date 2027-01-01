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
    enter: 220,
    exit: 170,
    sheetIn: 260,
    sheetOut: 190,
    layout: 220,
    stagger: 30,
    maxTotalStagger: 150,
  },
  easing: {
    enter: Easing.out(Easing.cubic),
    exit: Easing.in(Easing.cubic),
    move: Easing.out(Easing.cubic),
    // Shared smooth decelerate curve for all bottom sheets and cards:
    // instant start, velvety continuous settle, zero shock or bounce.
    sheet: Easing.bezier(0.22, 1, 0.36, 1),
    sheetExit: Easing.bezier(0.32, 0, 0.67, 0),
    linear: Easing.linear,
  },
  spring: {
    // Near critically damped: settles quickly with no visible overshoot.
    damping: 22,
    stiffness: 220,
    mass: 0.9,
  },
  sheetSpring: {
    // Near critically damped spring used for swipe-to-dismiss snap-back.
    damping: 28,
    stiffness: 340,
    mass: 0.85,
    overshootClamping: true,
  },
  distance: {
    sm: 8,
    md: 14,
    lg: 24,
  },
} as const;
