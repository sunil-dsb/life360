import { AccessibilityInfo } from "react-native";
import { useEffect, useState } from "react";

/**
 * System reduce-motion setting, tracked live. Animations that honour it
 * snap instantly instead of moving when this is true.
 */
export function useReduceMotionEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) setEnabled(value);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (value) => {
        setEnabled(value);
      }
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  return enabled;
}
