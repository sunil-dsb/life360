import { useMotionPreference } from "../motion/MotionProvider";

export { MotionProvider, useMotionPreference } from "../motion/MotionProvider";
export { MOTION } from "../motion/tokens";

/**
 * Backwards-compatible alias for the shared live reduce-motion preference.
 */
export function useReduceMotionEnabled(): boolean {
  return useMotionPreference();
}
