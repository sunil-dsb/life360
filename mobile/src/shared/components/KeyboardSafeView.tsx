import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  StyleSheet,
  View,
  type KeyboardEvent,
  type ScrollViewInstance,
  type ViewProps,
} from "react-native";

type ViewRefTarget = React.ComponentRef<typeof View>;

/**
 * Measures how many dp the active soft keyboard overlaps the bottom of
 * `containerRef` in window coordinates. Returns 0 when the OS already resized
 * the window (e.g. non-edge-to-edge adjustResize) and returns the exact IME
 * height above the container bottom on edge-to-edge Android / iOS.
 */
export function useKeyboardOverlap(
  containerRef: React.RefObject<ViewRefTarget | null>
): number {
  const [overlap, setOverlap] = useState(0);

  useEffect(() => {
    let active = true;
    let rafId: number | null = null;

    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const updateFromEvent = (event: KeyboardEvent) => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!active) return;

        const screenY = event.endCoordinates?.screenY ?? 0;
        const fallbackHeight = event.endCoordinates?.height ?? 0;
        const node = containerRef.current;

        if (!node || typeof node.measureInWindow !== "function") {
          setOverlap(Math.max(0, Math.round(fallbackHeight)));
          return;
        }

        node.measureInWindow((_x: number, y: number, _w: number, height: number) => {
          if (!active) return;
          if (height <= 0 || screenY <= 0) {
            setOverlap(Math.max(0, Math.round(fallbackHeight)));
            return;
          }
          const next = Math.max(0, Math.round(y + height - screenY));
          setOverlap(next);
        });
      });
    };

    const handleHide = () => {
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (active) setOverlap(0);
    };

    const showSub = Keyboard.addListener(showEvent, updateFromEvent);
    const hideSub = Keyboard.addListener(hideEvent, handleHide);
    const changeSub =
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardWillChangeFrame", updateFromEvent)
        : null;

    return () => {
      active = false;
      if (rafId != null) cancelAnimationFrame(rafId);
      showSub.remove();
      hideSub.remove();
      changeSub?.remove();
    };
  }, [containerRef]);

  return overlap;
}

/**
 * Schedules a smooth scroll on a form ScrollView after the soft keyboard and
 * container bottom inset have settled, canceling any pending timer on unmount.
 */
export function useKeyboardFocusScroll(
  scrollRef: React.RefObject<ScrollViewInstance | null>,
  delayMs = 240
): (target?: "end" | number) => void {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return useCallback(
    (target: "end" | number = "end") => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const node = scrollRef.current;
        if (!node) return;
        if (target === "end") {
          node.scrollToEnd({ animated: true });
        } else {
          node.scrollTo({ y: Math.max(0, target), animated: true });
        }
      }, delayMs);
    },
    [scrollRef, delayMs]
  );
}

type KeyboardSafeViewProps = ViewProps & {
  children: React.ReactNode;
};

/**
 * Full-height wrapper that reserves bottom padding equal to any keyboard
 * overlap above its bottom edge, preventing soft keyboards from covering form
 * inputs and submit buttons under Android edge-to-edge mode and iOS.
 */
export function KeyboardSafeView({
  children,
  style,
  ...props
}: KeyboardSafeViewProps) {
  const containerRef = useRef<ViewRefTarget>(null);
  const overlap = useKeyboardOverlap(containerRef);

  return (
    <View
      ref={containerRef}
      style={[
        styles.base,
        style,
        overlap > 0 ? { paddingBottom: overlap } : undefined,
      ]}
      {...props}
    >
      {children}
    </View>
  );
}

KeyboardSafeView.displayName = "KeyboardSafeView";

const styles = StyleSheet.create({
  base: {
    flex: 1,
  },
});
