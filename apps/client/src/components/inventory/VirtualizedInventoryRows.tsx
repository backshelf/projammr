"use client";

import { useRevealOpenRow } from "@/hooks/use-reveal-open-row";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Rows } from "@workspace/ui/components/layout/rows";
import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import { useDensity } from "@workspace/ui/lib/appearance";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** How many rows past the viewport the virtualiser keeps mounted on each side. */
const OVERSCAN = 10;

/** Approximate height of a collapsed two-line inventory row before measurement:
 *  title + meta (~36px), vertical padding (`2.5 * spacing * 2 * density`), and
 *  the 1px top hairline border (`border-rule`). */
const estimatedRowHeight = (density: number) =>
  Math.round(36 + 20 * density) + 1;

/**
 * Virtualised inventory row list attached to the page's `ScrollRoot`
 * (`useCanvasRoot`), with dynamic height measurement for expanded session
 * drill-downs and off-screen reveal when an expanded target sits outside the
 * viewport. Falls back to unwindowed rendering when `useCanvasRoot()` is
 * `undefined` (unit tests or embedded renders without a scroll root).
 */
export function VirtualizedInventoryRows<T>({
  items,
  getKey,
  expandedKey,
  expandedIndex,
  renderItem,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  /** Identifier of the expanded row, if any; changing it reveals the row when off-screen. */
  expandedKey: string | undefined;
  /** Index of the expanded row in `items`, or `-1` when none is visible. */
  expandedIndex: number;
  renderItem: (item: T, index: number) => ReactNode;
}) {
  const canvasRoot = useCanvasRoot();
  const density = useDensity();
  const reducedMotion = useReducedMotion();

  // `canvasRoot` is a ref on an ancestor `ScrollRoot`, so it can still be
  // unattached during the first commit's layout phase. One extra render once
  // mount has settled lets both `scrollMargin` and the virtualiser see it.
  const [refsSettled, setRefsSettled] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line @eslint-react/set-state-in-effect -- forces one post-mount render so ancestor ScrollRoot ref is attached
    setRefsSettled((n) => n + 1);
  }, []);

  const [scrollMetrics, setScrollMetrics] = useState({
    margin: 0,
    hasViewport: true,
  });
  const windowed = canvasRoot !== undefined && scrollMetrics.hasViewport;

  // Unwindowed renders keep the DOM-based reveal hook; windowed renders
  // scroll via the virtualiser so off-screen unmounted rows can be reached.
  const listRef = useRevealOpenRow<HTMLDivElement>(
    windowed ? undefined : expandedKey
  );

  useLayoutEffect(() => {
    const root = canvasRoot?.current;
    const list = listRef.current;
    if (!root || !list) return;

    const updateMetrics = () => {
      const rootRect = root.getBoundingClientRect();
      const margin =
        list.getBoundingClientRect().top - rootRect.top + root.scrollTop;
      const viewportHeight =
        root.clientHeight || root.offsetHeight || rootRect.height;
      const hasViewport = viewportHeight > 0;
      setScrollMetrics((prev) =>
        prev.margin === margin && prev.hasViewport === hasViewport
          ? prev
          : { margin, hasViewport }
      );
    };

    updateMetrics();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateMetrics);
    observer.observe(root);
    return () => observer.disconnect();
  }, [canvasRoot, listRef, refsSettled]);

  const scrollMargin = scrollMetrics.margin;

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => canvasRoot?.current ?? null,
    estimateSize: () => estimatedRowHeight(density),
    overscan: OVERSCAN,
    scrollMargin,
  });

  // Re-estimate row heights when the user changes density settings.
  const prevDensityRef = useRef(density);
  useEffect(() => {
    if (prevDensityRef.current === density) return;
    prevDensityRef.current = density;
    if (windowed) virtualizer.measure();
  }, [density, windowed, virtualizer]);

  // Re-measure the expanded row wrapper synchronously when its open state
  // changes so drill-down session lists fit without overlap even before a
  // ResizeObserver tick.
  useLayoutEffect(() => {
    if (!windowed || expandedIndex < 0) return;
    const rowEl = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${expandedIndex}"]`
    );
    if (rowEl) virtualizer.measureElement(rowEl);
  }, [windowed, expandedIndex, expandedKey, listRef, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();
  const hasVirtualItems = virtualItems.length > 0;

  // Scroll the virtualised list to an expanded row when it sits outside the
  // current viewport (e.g. opened from the constellation's "Show row" link or
  // direct URL). A row clicked directly is already visible and stays put.
  const revealedKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!windowed || refsSettled === 0 || !hasVirtualItems) return;
    if (expandedKey === undefined) {
      revealedKeyRef.current = undefined;
      return;
    }
    if (expandedIndex < 0) return;
    if (revealedKeyRef.current === expandedKey) return;

    const root = canvasRoot?.current;
    if (!root) return;

    revealedKeyRef.current = expandedKey;

    const row = listRef.current?.querySelector<HTMLElement>(
      '[aria-current="true"]'
    );
    if (row) {
      const rootRect = root.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (
        rootRect.height > 0 &&
        rowRect.top >= rootRect.top &&
        rowRect.bottom <= rootRect.bottom
      ) {
        return;
      }
    }

    virtualizer.scrollToIndex(expandedIndex, {
      align: "center",
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, [
    windowed,
    refsSettled,
    hasVirtualItems,
    expandedKey,
    expandedIndex,
    canvasRoot,
    listRef,
    virtualizer,
    reducedMotion,
  ]);

  if (!windowed) {
    return (
      <div ref={listRef}>
        <Rows>
          {items.map((item, index) => (
            <Fragment key={getKey(item)}>{renderItem(item, index)}</Fragment>
          ))}
        </Rows>
      </div>
    );
  }

  return (
    <div ref={listRef}>
      <Rows
        style={{
          height: virtualizer.getTotalSize(),
          position: "relative",
        }}
      >
        {virtualItems.map((virtualItem) => {
          const item = items[virtualItem.index];
          if (!item) return null;
          return (
            <div
              key={getKey(item)}
              ref={virtualizer.measureElement}
              data-index={virtualItem.index}
              className="flex flex-col"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualItem.start - scrollMargin}px)`,
              }}
            >
              {renderItem(item, virtualItem.index)}
            </div>
          );
        })}
      </Rows>
    </div>
  );
}
