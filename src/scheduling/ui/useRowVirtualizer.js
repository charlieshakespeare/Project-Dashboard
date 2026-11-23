import { useMemo } from "react";

/**
 * Hand-rolled fixed-row-height windowing — deliberately not @tanstack/react-virtual
 * (see PB-3 plan's deviation #1): row height is uniform, so this is the trivial
 * case that library exists for, and a dependency isn't materially better here.
 * Grid and Gantt both call this off the same `scrollTop`/`viewportHeight` so
 * their visible windows always agree.
 */
export function useRowVirtualizer({ rowCount, rowHeight, scrollTop, viewportHeight, overscan = 6 }) {
  return useMemo(() => {
    if (rowCount <= 0 || viewportHeight <= 0) {
      return { startIndex: 0, endIndex: -1, offsetY: 0, totalHeight: 0 };
    }
    const visibleCount = Math.ceil(viewportHeight / rowHeight);
    const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const endIndex = Math.min(rowCount - 1, startIndex + visibleCount + overscan * 2);
    return { startIndex, endIndex, offsetY: startIndex * rowHeight, totalHeight: rowCount * rowHeight };
  }, [rowCount, rowHeight, scrollTop, viewportHeight, overscan]);
}
