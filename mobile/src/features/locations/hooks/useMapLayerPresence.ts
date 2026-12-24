/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelAnimation,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { useMotionPreference } from "@/shared/motion/MotionProvider";
import { MOTION } from "@/shared/motion/tokens";

export type MapLayerPresence = {
  /** True while the layer is visible or still playing its exit animation. */
  mounted: boolean;
  /** Whether pins in this layer should respond to touches/accessibility. */
  interactive: boolean;
  /** 0 = hidden, 1 = fully visible; drives UI-thread marker styles. */
  progress: SharedValue<number>;
};

/**
 * Keeps a map annotation layer mounted through its exit animation so pins can
 * fade/settle out instead of being removed in one frame. Reversing mid-exit
 * continues from the current progress. Initial visible layers start at rest.
 */
export function useMapLayerPresence(visible: boolean): MapLayerPresence {
  const reduceMotion = useMotionPreference();
  const [exitingMounted, setExitingMounted] = useState(visible);
  const progress = useSharedValue(visible ? 1 : 0);
  const mountedRef = useRef(visible);
  const transitionRef = useRef(0);

  const handleExited = useCallback((transition: number) => {
    if (transitionRef.current !== transition) return;
    mountedRef.current = false;
    setExitingMounted(false);
  }, []);

  useEffect(() => {
    const transition = ++transitionRef.current;
    cancelAnimation(progress);

    if (visible) {
      if (!mountedRef.current) {
        mountedRef.current = true;
        setExitingMounted(true);
      }
      if (reduceMotion) {
        progress.value = 1;
      } else {
        progress.value = withTiming(1, {
          duration: MOTION.duration.enter,
          easing: MOTION.easing.enter,
        });
      }
      return () => {
        transitionRef.current += 1;
      };
    }

    if (!mountedRef.current) {
      progress.value = 0;
      return undefined;
    }

    if (reduceMotion) {
      progress.value = 0;
      mountedRef.current = false;
      setExitingMounted(false);
      return undefined;
    }

    progress.value = withTiming(
      0,
      {
        duration: MOTION.duration.exit,
        easing: MOTION.easing.exit,
      },
      (finished) => {
        if (finished) {
          scheduleOnRN(handleExited, transition);
        }
      }
    );

    return () => {
      transitionRef.current += 1;
    };
  }, [visible, reduceMotion, progress, handleExited]);

  return {
    mounted: visible || exitingMounted,
    interactive: visible,
    progress,
  };
}
