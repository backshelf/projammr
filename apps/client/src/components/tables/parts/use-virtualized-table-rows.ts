"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

import type { LoadedStatus } from "../use-loaded-window";

/** How many items past the viewport the virtualiser keeps mounted, each side;
 *  also the sentinel's trigger distance, there being no page size in the
 *  context to measure "a page from the end" against. */
export const OVERSCAN = 10;

export type UseVirtualizedTableRowsOptions<TItem> = {
  /** Flattened items indexed by the virtualiser (headers and rows alike). */
  items: readonly TItem[];
  /** Returns a row item's index in `pageRows`, or `null` for non-row slots such as section headers. */
  getRowIndex: (item: TItem) => number | null;
  /** Wrapper element whose top offset inside the canvas scroll root sets `scrollMargin`. */
  containerRef: RefObject<HTMLElement | null>;
  /** Extra height above the virtualised items inside `containerRef` (e.g. a table's `thead`). */
  getExtraOffset?: (container: HTMLElement) => number;
  /** Height pinned over the scroll root's top edge, which a row scrolled to must clear. */
  getPinnedHeight?: (container: HTMLElement) => number;
  /** First-paint height estimate for an item before `measureElement` runs. */
  estimateSize: (index: number) => number;
  /** Grouped views are per-group previews rather than pages, so `loadMore` stays suppressed. */
  grouped: boolean;
  loaded: LoadedStatus;
  loadMore: () => Promise<void>;
  /** Imperative scroll handle registered while windowed and cleared on unmount. */
  scrollToIndex: RefObject<((index: number) => void) | null>;
};

/**
 * Shared scroll-virtualisation and infinite-paging lifecycle for table views
 * (`GridSections` and `RowCardList`).
 *
 * Reads the page scroll root from `useCanvasRoot()`, falls back to unwindowed
 * rendering when no scroll root is mounted, measures `scrollMargin` once refs
 * have settled, wires `scrollToIndex.current` through a row-to-flat index map,
 * and triggers `loadMore()` when the window reaches within `OVERSCAN` items of
 * the loaded end in ungrouped mode.
 */
export function useVirtualizedTableRows<TItem>({
  items,
  getRowIndex,
  containerRef,
  getExtraOffset,
  getPinnedHeight,
  estimateSize,
  grouped,
  loaded,
  loadMore,
  scrollToIndex,
}: UseVirtualizedTableRowsOptions<TItem>) {
  // `undefined` where nothing published a scroll root (a test, an embedded
  // table with no page scroller); callers fall back to unwindowed rendering.
  const canvasRoot = useCanvasRoot();
  const windowed = canvasRoot !== undefined;

  // `canvasRoot` is a ref, attached during the same commit's layout phase as
  // this hook's own layout effects — an ancestor's ref can still be unattached
  // the first time this runs, so the very first render can find no scroll
  // element. One extra render once mount has fully settled (every ref in the
  // tree attached by the time a passive effect runs) lets both the margin below
  // and the virtualiser see it.
  const [refsSettled, setRefsSettled] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line @eslint-react/set-state-in-effect -- the state exists only to force this one extra render; see the comment above
    setRefsSettled((n) => n + 1);
  }, []);

  // The container's own offset inside the scroll root: content above it (the
  // toolbar, sticky header, or select-mode bar) is real height the virtualiser's
  // coordinate system otherwise knows nothing about, so a long scroll down would
  // read as still being near the top.
  const [scrollMargin, setScrollMargin] = useState(0);
  const [pinnedHeight, setPinnedHeight] = useState(0);
  useLayoutEffect(() => {
    const root = canvasRoot?.current;
    const container = containerRef.current;
    if (!root || !container) return;
    const extraOffset = getExtraOffset?.(container) ?? 0;
    setScrollMargin(
      container.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        root.scrollTop +
        extraOffset
    );
    setPinnedHeight(getPinnedHeight?.(container) ?? 0);
  }, [canvasRoot, containerRef, getExtraOffset, getPinnedHeight, refsSettled]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => canvasRoot?.current ?? null,
    estimateSize,
    overscan: OVERSCAN,
    scrollMargin,
    scrollPaddingStart: pinnedHeight,
  });

  // The scroll handle takes a row index (a row's position in `pageRows`);
  // grouped, a section header is its own slot in `items`, so a row's index
  // there can run ahead of its row index.
  const flatIndexByRowIndex = useMemo(() => {
    const map = new Map<number, number>();
    items.forEach((item, flatIndex) => {
      const rowIndex = getRowIndex(item);
      if (rowIndex != null) map.set(rowIndex, flatIndex);
    });
    return map;
  }, [items, getRowIndex]);

  // Callers (the row cursor, peek, the cell grid) walk past the loaded window
  // through this ref instead of reaching for the virtualiser themselves.
  useEffect(() => {
    if (!windowed) return;
    scrollToIndex.current = (rowIndex) => {
      const flatIndex = flatIndexByRowIndex.get(rowIndex);
      if (flatIndex == null) return;
      virtualizer.scrollToIndex(flatIndex, { align: "auto" });
    };
    return () => {
      scrollToIndex.current = null;
    };
  }, [windowed, virtualizer, scrollToIndex, flatIndexByRowIndex]);

  const virtualItems = virtualizer.getVirtualItems();
  const lastVirtualItem = virtualItems.at(-1);

  // Grouped mode is a per-group preview, not a page, so there is nothing to
  // append (the root reports no more rows while grouped, too). Ungrouped only,
  // and only once there is a window to have scrolled to the end of.
  const nearEnd =
    windowed &&
    !grouped &&
    lastVirtualItem !== undefined &&
    items.length - 1 - lastVirtualItem.index <= OVERSCAN;
  useEffect(() => {
    if (!nearEnd || !loaded.hasMore || loaded.state !== "idle") return;
    void loadMore();
  }, [nearEnd, loaded.hasMore, loaded.state, loadMore]);

  return {
    windowed,
    virtualizer,
    virtualItems,
    lastVirtualItem,
    scrollMargin,
    nearEnd,
  };
}
