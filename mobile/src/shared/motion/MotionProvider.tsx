import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { AccessibilityInfo } from "react-native";

const MotionPreferenceContext = createContext<boolean | null>(null);

/**
 * Keeps one live subscription to the system reduce-motion setting for the
 * whole app. Animations read the value through `useMotionPreference()` so
 * adding a reduce-motion check does not add another native listener.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) setReduceMotion(value);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (value) => setReduceMotion(value)
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  return (
    <MotionPreferenceContext.Provider value={reduceMotion}>
      {children}
    </MotionPreferenceContext.Provider>
  );
}

/**
 * System reduce-motion setting. Uses the app-level provider when present and
 * falls back to a local subscription for components rendered in isolation
 * (tests, storybook, etc.).
 */
export function useMotionPreference(): boolean {
  const contextValue = useContext(MotionPreferenceContext);
  const [localValue, setLocalValue] = useState(false);

  useEffect(() => {
    if (contextValue !== null) return undefined;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) setLocalValue(value);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (value) => setLocalValue(value)
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, [contextValue]);

  return contextValue ?? localValue;
}
