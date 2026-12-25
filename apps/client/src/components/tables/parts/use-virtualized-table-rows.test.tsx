import { CanvasRootProvider } from "@workspace/ui/components/layout/scroll-root";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useRef, type ReactNode, type RefObject } from "react";

import type { LoadedStatus } from "../use-loaded-window";
import {
  OVERSCAN,
  useVirtualizedTableRows,
  type UseVirtualizedTableRowsOptions,
} from "./use-virtualized-table-rows";

type TestItem =
  { kind: "header"; label: string } | { kind: "row"; rowIndex: number };

const getItemRowIndex = (item: TestItem) =>
  item.kind === "row" ? item.rowIndex : null;

const makeRows = (count: number): TestItem[] =>
  Array.from({ length: count }, (_, rowIndex) => ({
    kind: "row",
    rowIndex,
  }));

const rectOf = (top: number, height = 0): DOMRect =>
  ({
    top,
    left: 0,
    right: 0,
    bottom: top + height,
    width: 0,
    height,
    x: 0,
    y: top,
    toJSON: () => {},
  }) as DOMRect;

function VirtualCanvas({
  height,
  rootTop = 0,
  scrollTop = 0,
  children,
}: {
  height: number;
  rootTop?: number;
  scrollTop?: number;
  children: ReactNode;
}): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const setRef = (node: HTMLDivElement | null) => {
    containerRef.current = node;
    if (!node) return;
    Object.defineProperty(node, "offsetHeight", {
      configurable: true,
      value: height,
    });
    Object.defineProperty(node, "clientHeight", {
      configurable: true,
      value: height,
    });
    Object.defineProperty(node, "scrollTop", {
      configurable: true,
      writable: true,
      value: scrollTop,
    });
    Object.defineProperty(node, "getBoundingClientRect", {
      configurable: true,
      value: () => rectOf(rootTop, height),
    });
  };
  return (
    <CanvasRootProvider containerRef={containerRef}>
      <div ref={setRef}>{children}</div>
    </CanvasRootProvider>
  );
}

type HookSnapshot = ReturnType<typeof useVirtualizedTableRows<TestItem>>;

function Harness({
  items,
  containerTop = 0,
  theadHeight = 0,
  getExtraOffset,
  estimateSize = () => 40,
  grouped = false,
  loaded = { state: "idle", hasMore: false, count: items.length },
  loadMore = async () => {},
  scrollToIndex,
  onSnapshot,
}: {
  items: readonly TestItem[];
  containerTop?: number;
  theadHeight?: number;
  getExtraOffset?: UseVirtualizedTableRowsOptions<TestItem>["getExtraOffset"];
  estimateSize?: (index: number) => number;
  grouped?: boolean;
  loaded?: LoadedStatus;
  loadMore?: () => Promise<void>;
  scrollToIndex: RefObject<((index: number) => void) | null>;
  onSnapshot: (snapshot: HookSnapshot) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const setContainerRef = (node: HTMLDivElement | null) => {
    containerRef.current = node;
    if (!node) return;
    Object.defineProperty(node, "getBoundingClientRect", {
      configurable: true,
      value: () => rectOf(containerTop, 0),
    });
  };
  const setTheadRef = (node: HTMLTableSectionElement | null) => {
    if (!node) return;
    Object.defineProperty(node, "getBoundingClientRect", {
      configurable: true,
      value: () => rectOf(containerTop, theadHeight),
    });
  };

  const result = useVirtualizedTableRows({
    items,
    getRowIndex: getItemRowIndex,
    containerRef,
    getExtraOffset,
    estimateSize,
    grouped,
    loaded,
    loadMore,
    scrollToIndex,
  });
  onSnapshot(result);

  return (
    <div ref={setContainerRef}>
      {theadHeight > 0 ? (
        <table>
          <thead ref={setTheadRef}>
            <tr>
              <th>Header</th>
            </tr>
          </thead>
        </table>
      ) : null}
    </div>
  );
}

afterEach(cleanup);

describe("useVirtualizedTableRows", () => {
  it("exports OVERSCAN = 10", () => {
    expect(OVERSCAN).toBe(10);
  });

  it("falls back to unwindowed mode and suppresses scrollToIndex and loadMore without a CanvasRootProvider", async () => {
    const loadMore = mock(async () => {});
    const scrollToIndex: RefObject<((index: number) => void) | null> = {
      current: null,
    };
    let latest!: HookSnapshot;

    render(
      <Harness
        items={makeRows(5)}
        loaded={{ state: "idle", hasMore: true, count: 5 }}
        loadMore={loadMore}
        scrollToIndex={scrollToIndex}
        onSnapshot={(s) => {
          latest = s;
        }}
      />
    );
    await act(async () => {});

    expect(latest.windowed).toBe(false);
    expect(latest.scrollMargin).toBe(0);
    expect(latest.nearEnd).toBe(false);
    expect(scrollToIndex.current).toBeNull();
    expect(loadMore).not.toHaveBeenCalled();
  });

  it("measures scrollMargin from container top, root top, root scrollTop, and optional getExtraOffset", async () => {
    const scrollToIndex: RefObject<((index: number) => void) | null> = {
      current: null,
    };
    let latest!: HookSnapshot;

    const getTheadHeight = (container: HTMLElement) =>
      container.querySelector("thead")?.getBoundingClientRect().height ?? 0;

    render(
      <VirtualCanvas height={400} rootTop={20} scrollTop={50}>
        <Harness
          items={makeRows(100)}
          containerTop={100}
          theadHeight={36}
          getExtraOffset={getTheadHeight}
          scrollToIndex={scrollToIndex}
          onSnapshot={(s) => {
            latest = s;
          }}
        />
      </VirtualCanvas>
    );
    await act(async () => {});

    // (100 - 20) + 50 + 36 = 166
    expect(latest.windowed).toBe(true);
    expect(latest.scrollMargin).toBe(166);
    expect(latest.virtualItems.length).toBeGreaterThan(0);
    expect(latest.virtualItems.length).toBeLessThan(100);
  });

  it("maps row indices past section headers in scrollToIndex, ignores unknown indices, and clears on unmount", async () => {
    const scrollToIndex: RefObject<((index: number) => void) | null> = {
      current: null,
    };
    let latest!: HookSnapshot;

    const groupedItems: TestItem[] = [
      { kind: "header", label: "Group A" }, // flat 0
      { kind: "row", rowIndex: 0 }, // flat 1
      { kind: "header", label: "Group B" }, // flat 2
      { kind: "row", rowIndex: 1 }, // flat 3
      { kind: "row", rowIndex: 2 }, // flat 4
    ];

    const { unmount } = render(
      <VirtualCanvas height={300}>
        <Harness
          items={groupedItems}
          grouped
          scrollToIndex={scrollToIndex}
          onSnapshot={(s) => {
            latest = s;
          }}
        />
      </VirtualCanvas>
    );
    await act(async () => {});

    expect(scrollToIndex.current).not.toBeNull();

    const calls: Array<{ index: number; align?: string }> = [];
    latest.virtualizer.scrollToIndex = ((
      index: number,
      options?: { align?: string }
    ) => {
      calls.push({ index, align: options?.align });
    }) as typeof latest.virtualizer.scrollToIndex;

    scrollToIndex.current?.(1);
    scrollToIndex.current?.(999);

    expect(calls).toEqual([{ index: 3, align: "auto" }]);

    unmount();
    expect(scrollToIndex.current).toBeNull();
  });

  it("triggers loadMore only when windowed, ungrouped, nearEnd, hasMore, and idle", async () => {
    const scrollToIndex: RefObject<((index: number) => void) | null> = {
      current: null,
    };

    // 1. Ungrouped, nearEnd, hasMore, idle -> calls loadMore
    const loadMoreIdle = mock(async () => {});
    const r1 = render(
      <VirtualCanvas height={500}>
        <Harness
          items={makeRows(15)}
          grouped={false}
          loaded={{ state: "idle", hasMore: true, count: 15 }}
          loadMore={loadMoreIdle}
          scrollToIndex={scrollToIndex}
          onSnapshot={() => {}}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(loadMoreIdle).toHaveBeenCalledTimes(1);
    r1.unmount();

    // 2. Grouped -> suppresses loadMore
    const loadMoreGrouped = mock(async () => {});
    const r2 = render(
      <VirtualCanvas height={500}>
        <Harness
          items={makeRows(15)}
          grouped={true}
          loaded={{ state: "idle", hasMore: true, count: 15 }}
          loadMore={loadMoreGrouped}
          scrollToIndex={scrollToIndex}
          onSnapshot={() => {}}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(loadMoreGrouped).not.toHaveBeenCalled();
    r2.unmount();

    // 3. Loading state -> suppresses loadMore
    const loadMoreLoading = mock(async () => {});
    const r3 = render(
      <VirtualCanvas height={500}>
        <Harness
          items={makeRows(15)}
          grouped={false}
          loaded={{ state: "loading", hasMore: true, count: 15 }}
          loadMore={loadMoreLoading}
          scrollToIndex={scrollToIndex}
          onSnapshot={() => {}}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(loadMoreLoading).not.toHaveBeenCalled();
    r3.unmount();

    // 4. Error state -> suppresses loadMore
    const loadMoreError = mock(async () => {});
    const r4 = render(
      <VirtualCanvas height={500}>
        <Harness
          items={makeRows(15)}
          grouped={false}
          loaded={{ state: "error", hasMore: true, count: 15 }}
          loadMore={loadMoreError}
          scrollToIndex={scrollToIndex}
          onSnapshot={() => {}}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(loadMoreError).not.toHaveBeenCalled();
    r4.unmount();

    // 5. hasMore: false -> suppresses loadMore
    const loadMoreNoMore = mock(async () => {});
    const r5 = render(
      <VirtualCanvas height={500}>
        <Harness
          items={makeRows(15)}
          grouped={false}
          loaded={{ state: "idle", hasMore: false, count: 15 }}
          loadMore={loadMoreNoMore}
          scrollToIndex={scrollToIndex}
          onSnapshot={() => {}}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(loadMoreNoMore).not.toHaveBeenCalled();
    r5.unmount();

    // 6. Far from end (200 rows in a 300px viewport) -> suppresses loadMore
    const loadMoreFar = mock(async () => {});
    let farSnapshot!: HookSnapshot;
    const r6 = render(
      <VirtualCanvas height={300}>
        <Harness
          items={makeRows(200)}
          grouped={false}
          loaded={{ state: "idle", hasMore: true, count: 200 }}
          loadMore={loadMoreFar}
          scrollToIndex={scrollToIndex}
          onSnapshot={(s) => {
            farSnapshot = s;
          }}
        />
      </VirtualCanvas>
    );
    await act(async () => {});
    expect(farSnapshot.nearEnd).toBe(false);
    expect(loadMoreFar).not.toHaveBeenCalled();
    r6.unmount();
  });
});
