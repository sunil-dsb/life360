import type { EdgeInsets } from "react-native-safe-area-context";

export type HistorySheetSnap = "peek" | "half" | "full";
export type HistorySheetHeights = Record<HistorySheetSnap, number>;

/** Space left above the fully expanded sheet (keeps the top bar visible). */
export const SHEET_TOP_GAP_BASE = 64;

/**
 * Estimated visible sheet height for camera padding. The sheet measures its
 * own header for pixel-perfect snapping and reports exact heights back to
 * the screen; these values cover the first frame before that measurement.
 */
export function sheetVisibleHeight(
  snap: HistorySheetSnap,
  windowHeight: number,
  insets: EdgeInsets,
): number {
  if (snap === "full") return Math.max(320, windowHeight - insets.top - SHEET_TOP_GAP_BASE);
  if (snap === "half") return Math.round(windowHeight * 0.55);
  return 190;
}

export function approximateSheetHeights(
  windowHeight: number,
  insets: EdgeInsets,
): HistorySheetHeights {
  return {
    peek: sheetVisibleHeight("peek", windowHeight, insets),
    half: sheetVisibleHeight("half", windowHeight, insets),
    full: sheetVisibleHeight("full", windowHeight, insets),
  };
}
