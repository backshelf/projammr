import type { DataTableProps } from "@/components/tables/generic-table-types";
import {
  columns,
  deferredLoad,
  renderGrid,
  rowsOf,
  TestDataTable,
  type Row,
} from "@/components/tables/test-support";
import { CanvasRootProvider } from "@workspace/ui/components/layout/scroll-root";
import { ViewportProvider } from "@workspace/ui/hooks/use-mobile";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { stubGlobal } from "@workspace/test/globals";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import { useRef, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

// The card list is the phone's presentation of the same rows: the root picks
// it over the grid, and the `Cards` part builds the cards, sections, selection
// and expansion wiring. `test-support` restores the globals stubbed here.

const peek = {
  toPeekRow: (row: Row) => ({ id: row.id, title: row.title }),
  href: (row: Row) => `/track/${row.id}`,
  titleField: "title",
};

type Kid = { id: number; title: string };
const KIDS: Record<number, Kid[]> = {
  10: [
    { id: 101, title: "One (demo)" },
    { id: 102, title: "One (radio edit)" },
  ],
};

// The table types its child rows as `never` unless a suite names them, so the
// hierarchy reaches it through the one cast that hands over the child type.
const hierarchy: Pick<DataTableProps<Row>, "cards" | "subRows"> = {
  cards: {
    childCard: (child: Kid) => ({
      id: child.id,
      title: child.title,
      status: {
        id: 3,
        name: "Mixing",
        percentage: 60,
        colourHex: "var(--ink-soft)",
      },
    }),
    childNoun: "take",
  },
  subRows: {
    getRows: (row) => KIDS[row.id] as never[] | undefined,
    cells: {},
  },
};

/**
 * `useIsMobile` reads `window.matchMedia` to subscribe and `innerWidth` for its
 * answer, and the test DOM provides the first of them not at all.
 */
function stubViewport(phone: boolean) {
  stubGlobal("innerWidth", phone ? 400 : 1024);
  stubGlobal("matchMedia", () => ({
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** The server snapshot is desktop, so the list appears a tick after mount. */
async function renderCards(overrides: Parameters<typeof renderGrid>[2] = {}) {
  stubViewport(true);
  const result = renderGrid(undefined, undefined, {
    peek,
    cards: {},
    ...overrides,
  });
  await screen.findAllByRole("list");
  return result;
}

// happy-dom starts on about:blank, where the table's URL state never sees a
// query, so the location is set through the window's own controller.
type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

const rowItems = () => screen.getAllByRole("listitem");

describe("Cards", () => {
  it("replaces the grid with a linked card list on the phone tier", async () => {
    const { container } = await renderCards();

    expect(screen.queryByRole("grid")).toBeNull();
    expect(rowItems().map((item) => item.textContent)).toEqual(["One", "Two"]);
    expect(container.querySelector("[data-cell]")).toBeNull();
    expect(screen.getByRole("link", { name: "Two" }).getAttribute("href")).toBe(
      "/track/11"
    );
  });

  it("drops Open from a card's action sheet and keeps the page and Rename", async () => {
    await renderCards({
      rowActions: { label: (row) => row.title },
      onCellSave: async () => true,
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for row One" })
      );
    });

    expect(await screen.findByRole("button", { name: "Open" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rename" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Open in side panel" })
    ).toBeNull();
  });

  it("renames a card inline inside RowActionSheet without opening PeekPanel", async () => {
    const onCellSave = mock(async () => true);
    await renderCards({
      rowActions: { label: (row) => row.title },
      onCellSave,
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for row One" })
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("New title");
    fireEvent.change(input, { target: { value: "One (Mix 2)" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onCellSave).toHaveBeenCalledWith(10, "title", "One (Mix 2)");
    expect(screen.queryByRole("button", { name: "Close panel" })).toBeNull();
  });

  it("expands a card with children to show them, and collapses it again", async () => {
    await renderCards({
      ...hierarchy,
      peek: {
        ...peek,
        toPeekRow: (row: Row) => ({
          ...peek.toPeekRow(row),
          subtitle: row.id === 10 ? "2 takes" : undefined,
        }),
      },
    });

    expect(screen.queryByText("One (demo)")).toBeNull();
    expect(screen.queryByRole("button", { name: /of row Two/ })).toBeNull();

    // The control counts what it opens, so the subtitle does not as well.
    expect(screen.getAllByText("2 takes")).toHaveLength(1);
    const expand = screen.getByRole("button", {
      name: "Show 2 takes of row One",
    });
    await act(async () => {
      fireEvent.click(expand);
    });

    expect(screen.getByText("One (demo)")).toBeTruthy();
    expect(screen.getByText("One (radio edit)")).toBeTruthy();
    expect(screen.getAllByText("MIXING")).toHaveLength(2);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Hide 2 takes of row One" })
      );
    });

    expect(screen.queryByText("One (demo)")).toBeNull();
  });

  describe("grouped", () => {
    afterEach(() => happyDOM.setURL(START_URL));

    const grouped = {
      persistStateInUrl: true,
      groupByOptions: [{ id: "genre", label: "Genre", filterParam: "genre" }],
      getRowGroupKey: (row: Row) => row.genre,
      serverGroups: [
        { key: "Rock", label: "Rock", count: 30 },
        { key: "Pop", label: "Pop", count: 1 },
      ],
    };

    it("draws a headed section per group, with Show all only where the page holds part of it", async () => {
      happyDOM.setURL("http://localhost/project/1/tracks?group=genre");
      await renderCards(grouped);

      expect(
        screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)
      ).toEqual(["Rock30Show all 30 →", "Pop1"]);
      expect(screen.getByRole("list", { name: "Rock" }).textContent).toBe(
        "One"
      );
      expect(screen.getByRole("list", { name: "Pop" }).textContent).toBe("Two");
    });

    it("drops the grouping when Show all narrows to a group", async () => {
      happyDOM.setURL("http://localhost/project/1/tracks?group=genre");
      await renderCards(grouped);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Show all 30 →" }));
      });

      expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
      expect(rowItems()).toHaveLength(2);
    });
  });

  describe("select mode", () => {
    async function enterSelectMode() {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Sort" }));
      });
      await act(async () => {
        fireEvent.click(
          await screen.findByRole("switch", { name: /Select rows/ })
        );
      });
    }

    const checkbox = (title: string) =>
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: `Select row ${title}`,
      });

    it("selects cards instead of opening them, adds bottom clearance, and Done leaves the mode", async () => {
      const { container } = await renderCards({ enableSelection: true });

      expect(screen.queryByRole("checkbox")).toBeNull();
      await enterSelectMode();

      const selectContainer = container.querySelector(
        '[data-select-mode="true"]'
      );
      expect(selectContainer?.className).toContain("pb-20");

      expect(screen.queryByRole("link", { name: "One" })).toBeNull();
      await act(async () => {
        fireEvent.click(checkbox("One"));
      });
      expect(checkbox("One").checked).toBe(true);
      expect(checkbox("Two").checked).toBe(false);
      expect(screen.getByLabelText("Clear selection")).toBeTruthy();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
      });

      // The bar leaves through an exit animation the harness does not run to
      // the end, so the checkbox going is what shows the mode is over.
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.getByRole("link", { name: "One" })).toBeTruthy();
    });

    it("starts from a card's action sheet, with that card ticked", async () => {
      await renderCards({
        enableSelection: true,
        rowActions: { label: (row) => row.title },
      });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Actions for row Two" })
        );
      });
      await act(async () => {
        fireEvent.click(await screen.findByRole("button", { name: "Select" }));
      });

      expect((await screen.findByText("Done")).textContent).toBe("Done");
      expect(checkbox("Two").checked).toBe(true);
      expect(checkbox("One").checked).toBe(false);
    });

    it("ticks a card from a tap on its title", async () => {
      await renderCards({ enableSelection: true });
      await enterSelectMode();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Two" }));
      });

      expect(checkbox("Two").checked).toBe(true);
    });
  });

  it("falls back to the grid on desktop or when peek config is absent", async () => {
    stubViewport(false);
    const desktop = renderGrid(undefined, undefined, { peek, cards: {} });
    await act(async () => {});
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("grid")).toBeTruthy();
    desktop.unmount();

    stubViewport(true);
    renderGrid(undefined, undefined, { cards: {} });
    await act(async () => {});
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("grid")).toBeTruthy();
  });

  it("renders only CardList for mobile SSR hints and only GridTable for desktop SSR hints", () => {
    const mobileHtml = renderToStaticMarkup(
      <ViewportProvider initialTier="mobile">
        <TestDataTable
          data={rowsOf(2)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </ViewportProvider>
    );
    const mobileDoc = new DOMParser().parseFromString(mobileHtml, "text/html");
    expect(mobileDoc.querySelector('[role="grid"]')).toBeNull();
    expect(mobileDoc.querySelector('[role="list"]')).not.toBeNull();
    expect(mobileDoc.body.textContent).toContain("Track 1");
    expect(mobileHtml).not.toContain("phone:invisible");

    const desktopHtml = renderToStaticMarkup(
      <ViewportProvider initialTier="desktop">
        <TestDataTable
          data={rowsOf(2)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </ViewportProvider>
    );
    const desktopDoc = new DOMParser().parseFromString(
      desktopHtml,
      "text/html"
    );
    expect(desktopDoc.querySelector('[role="grid"]')).not.toBeNull();
    expect(desktopDoc.querySelector('[role="list"]')).toBeNull();
    expect(desktopDoc.body.textContent).toContain("Track 1");

    const ids = Array.from(desktopDoc.querySelectorAll("[id]")).map(
      (el) => el.id
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("hydrates mobile hint with zero GridTable ResizeObservers and zero hydration errors, and reconciles mismatched hints cleanly", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    const observe = mock(() => {});
    const disconnect = mock(() => {});
    let mobile = true;
    const listeners = new Set<() => void>();

    stubGlobal("innerWidth", 390);
    stubGlobal("matchMedia", () => ({
      get matches() {
        return mobile;
      },
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) =>
        listeners.delete(fn),
    }));
    stubGlobal(
      "ResizeObserver",
      class {
        observe = observe;
        disconnect = disconnect;
        unobserve() {}
      }
    );

    const mobileTree = (
      <ViewportProvider initialTier="mobile">
        <TestDataTable
          data={rowsOf(2)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </ViewportProvider>
    );
    const mobileHtml = renderToString(mobileTree);
    expect(mobileHtml).not.toContain('role="grid"');
    expect(mobileHtml).toContain('role="list"');

    const container = document.createElement("div");
    container.innerHTML = mobileHtml;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        root = hydrateRoot(container, mobileTree);
      });

      expect(container.querySelector('[role="list"]')).not.toBeNull();
      expect(container.querySelector('[role="grid"]')).toBeNull();
      expect(observe).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();

      // Resizing across 768px mounts GridTable cleanly on demand.
      await act(async () => {
        mobile = false;
        stubGlobal("innerWidth", 1024);
        for (const fn of listeners) fn();
      });

      expect(container.querySelector('[role="grid"]')).not.toBeNull();
      expect(container.querySelector('[role="list"]')).toBeNull();
      expect(observe).toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }

    // Mismatched hint: desktop SSR on a narrow phone viewport hydrates cleanly
    // and reconciles to CardList after commit without hydration mismatch errors.
    mobile = true;
    stubGlobal("innerWidth", 390);
    const desktopHintTree = (
      <ViewportProvider initialTier="desktop">
        <TestDataTable
          data={rowsOf(2)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </ViewportProvider>
    );
    const desktopHtml = renderToString(desktopHintTree);
    expect(desktopHtml).toContain('role="grid"');
    expect(desktopHtml).not.toContain('role="list"');

    const mismatchContainer = document.createElement("div");
    mismatchContainer.innerHTML = desktopHtml;
    document.body.appendChild(mismatchContainer);

    let mismatchRoot: ReturnType<typeof hydrateRoot> | null = null;
    try {
      await act(async () => {
        mismatchRoot = hydrateRoot(mismatchContainer, desktopHintTree);
      });

      expect(mismatchContainer.querySelector('[role="list"]')).not.toBeNull();
      expect(mismatchContainer.querySelector('[role="grid"]')).toBeNull();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        mismatchRoot?.unmount();
      });
      mismatchContainer.remove();
      consoleError.mockRestore();
    }
  });

  it("disconnects GridTable ResizeObserver when resizing from desktop to mobile and preserves selection across 768px", async () => {
    let mobile = false;
    const listeners = new Set<() => void>();
    const disconnect = mock(() => {});
    const observe = mock(() => {});

    stubGlobal("innerWidth", 1024);
    stubGlobal("matchMedia", () => ({
      get matches() {
        return mobile;
      },
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) =>
        listeners.delete(fn),
    }));
    stubGlobal(
      "ResizeObserver",
      class {
        observe = observe;
        disconnect = disconnect;
        unobserve() {}
      }
    );

    renderGrid(undefined, undefined, {
      peek,
      cards: {},
      enableSelection: true,
    });

    // Desktop after hydration: GridTable mounted, CardList pruned.
    expect(screen.getByRole("grid")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(observe).toHaveBeenCalled();

    // Select first row on desktop before resizing to mobile (index 0 is header Select all).
    const rowCheckbox = screen.getAllByRole<HTMLInputElement>("checkbox")[1]!;
    await act(async () => {
      fireEvent.click(rowCheckbox);
    });
    expect(rowCheckbox.checked).toBe(true);

    // Resize below 768px: GridTable unmounts (disconnects ResizeObserver), Cards mounts.
    await act(async () => {
      mobile = true;
      stubGlobal("innerWidth", 390);
      for (const listener of listeners) listener();
    });

    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByRole("list")).toBeTruthy();
    expect(disconnect).toHaveBeenCalled();

    // Resize back above 768px: GridTable remounts with selection intact, Cards prunes.
    await act(async () => {
      mobile = false;
      stubGlobal("innerWidth", 1024);
      for (const listener of listeners) listener();
    });

    expect(screen.getByRole("grid")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getAllByRole<HTMLInputElement>("checkbox")[1]!.checked).toBe(
      true
    );
  });
});

// The virtualised window: only a screenful plus overscan mounts, the sentinel
// appends the next page at the loaded end (never while grouped), and a failed
// page shows a retry line. happy-dom does no layout, so the scroll element and
// every card need a fixed size stood in for it, or the virtualiser sees a
// zero-height world and renders either nothing or everything.
describe("Cards virtualised", () => {
  const CARD_HEIGHT = 56;
  // Stands in for the toolbar and select-mode bar above the list, so
  // `scrollMargin` is exercised at a non-zero value — happy-dom's rects are
  // all zero otherwise, which would let a `scrollMargin` sign error (see
  // below) pass silently.
  const SCROLL_MARGIN = 64;
  let restoreCardOffsetHeight: () => void;
  let restoreGetBoundingClientRect: () => void;

  beforeAll(() => {
    const proto = HTMLDivElement.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get: () => CARD_HEIGHT,
    });
    restoreCardOffsetHeight = () => {
      if (original) Object.defineProperty(proto, "offsetHeight", original);
    };

    const rectProto = Element.prototype;
    const originalRect = rectProto.getBoundingClientRect;
    rectProto.getBoundingClientRect = function (this: Element) {
      return {
        top: SCROLL_MARGIN,
        left: 0,
        right: 0,
        bottom: SCROLL_MARGIN,
        width: 0,
        height: 0,
        x: 0,
        y: SCROLL_MARGIN,
        toJSON: () => {},
      } as DOMRect;
    };
    restoreGetBoundingClientRect = () => {
      rectProto.getBoundingClientRect = originalRect;
    };
  });
  afterAll(() => {
    restoreCardOffsetHeight();
    restoreGetBoundingClientRect();
  });
  afterEach(() => happyDOM.setURL(START_URL));

  /** Publishes a scroll root of a fixed size — happy-dom never measures a
   *  real one — so the list inside it virtualises instead of falling back to
   *  rendering every card unwindowed. Its own rect reads `top: 0` (unlike
   *  every other element, stubbed above to `SCROLL_MARGIN`), so the list's
   *  offset inside it comes out to exactly `SCROLL_MARGIN`. */
  function VirtualCanvas({
    height,
    children,
  }: {
    height: number;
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
      Object.defineProperty(node, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height,
          x: 0,
          y: 0,
          toJSON: () => {},
        }),
      });
    };
    return (
      <CanvasRootProvider containerRef={containerRef}>
        <div ref={setRef}>{children}</div>
      </CanvasRootProvider>
    );
  }

  /** Also the seed page's length, so a small fixture already holds a whole
   *  page and the window's `hasMore` is true from the first render. */
  const PAGE = 15;

  it("mounts far fewer cards than a 200-row list holds", async () => {
    stubViewport(true);
    const { container } = render(
      <VirtualCanvas height={320}>
        <TestDataTable
          data={rowsOf(200)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </VirtualCanvas>
    );
    await screen.findAllByRole("list");

    const mounted = container.querySelectorAll("[data-index]");
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(100);
  });

  it("positions the first card flush with the list, scrollMargin subtracted out", async () => {
    stubViewport(true);
    const { container } = render(
      <VirtualCanvas height={320}>
        <TestDataTable
          data={rowsOf(PAGE)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
        />
      </VirtualCanvas>
    );
    await screen.findAllByRole("list");
    await act(async () => {});

    // `virtualItem.start` carries `SCROLL_MARGIN` baked in; a wrong sign
    // there would put the first card at `translateY(64px)` instead, with a
    // matching gap above it.
    const first = container.querySelector('[data-index="0"]');
    expect((first as HTMLElement | null)?.style.transform).toBe(
      "translateY(0px)"
    );
  });

  it("calls loadMore once when the window reaches the loaded end", async () => {
    stubViewport(true);
    const { load, calls } = deferredLoad();

    render(
      <VirtualCanvas height={500}>
        <TestDataTable
          data={rowsOf(PAGE)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
          serverPage={{ rowCount: 20, load }}
        />
      </VirtualCanvas>
    );
    await screen.findAllByRole("list");
    await act(async () => {});

    expect(calls).toHaveLength(1);
    expect(calls[0]?.page).toBe(2);
  });

  it("calls no loadMore at the end of a grouped view", async () => {
    stubViewport(true);
    happyDOM.setURL("http://localhost/project/1/tracks?group=genre");
    const { load, calls } = deferredLoad();

    render(
      <VirtualCanvas height={500}>
        <TestDataTable
          data={rowsOf(PAGE)}
          columns={columns}
          peek={peek}
          cards={{}}
          serverPage={{ rowCount: 20, load }}
          entityLabel="track"
          groupByOptions={[
            { id: "genre", label: "Genre", filterParam: "genre" },
          ]}
          getRowGroupKey={(row: Row) => row.genre}
          serverGroups={[
            { key: "Rock", label: "Rock", count: 8 },
            { key: "Pop", label: "Pop", count: 7 },
          ]}
        />
      </VirtualCanvas>
    );
    await screen.findAllByRole("list");
    await act(async () => {});

    expect(calls).toHaveLength(0);
  });

  it("shows a retry line on a failed page, and refetches it on Retry", async () => {
    stubViewport(true);
    const { load, calls, settle } = deferredLoad();

    render(
      <VirtualCanvas height={500}>
        <TestDataTable
          data={rowsOf(PAGE)}
          columns={columns}
          persistStateInUrl={false}
          peek={peek}
          cards={{}}
          serverPage={{ rowCount: 20, load }}
        />
      </VirtualCanvas>
    );
    await screen.findAllByRole("list");
    await act(async () => {});

    await settle(calls[0]);

    expect(screen.getByText("Couldn't load more rows")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});

    expect(calls).toHaveLength(2);
    expect(calls[1]?.page).toBe(2);
  });

  it("renders + Add on phones and creates a row from the mobile draft form", async () => {
    const onCreate = mock(async () => true);
    await renderCards({
      entityLabel: "track",
      newRow: {
        entityLabel: "track",
        fields: {
          title: { type: "text", placeholder: "Track title", required: true },
        },
        onCreate,
      },
    });

    const addBtn = screen.getByRole("button", { name: "+ Add track" });
    fireEvent.click(addBtn);

    const input = screen.getByPlaceholderText("Track title *");
    fireEvent.change(input, { target: { value: "Dawn Chorus" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create track" }));
    });

    expect(onCreate).toHaveBeenCalledWith({ title: "Dawn Chorus" });
  });

  it("offers collection track Reorder mode for editors and withholds it from viewers", async () => {
    const onMove = mock(async () => true);
    const reorder = {
      columnId: "trackNumber",
      onMove,
      onSetPlace: mock(async () => true),
    };
    await renderCards({
      reorder,
      rowActions: { label: (row) => row.title },
    });

    const reorderBtn = screen.getByRole("button", { name: "Reorder" });
    fireEvent.click(reorderBtn);

    const handles = await screen.findAllByRole("button", {
      name: /^Drag to reorder /,
    });
    expect(handles).toHaveLength(2);
    expect(handles[0]!.style.touchAction).toBe("none");

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(
      screen.queryByRole("button", { name: /^Drag to reorder / })
    ).toBeNull();

    cleanup();
    stubViewport(true);
    renderGrid("viewer", undefined, {
      peek,
      cards: {},
      reorder,
    });
    await screen.findAllByRole("list");
    expect(screen.queryByRole("button", { name: "Reorder" })).toBeNull();
  });

  it("reorders cards with single-pointer Move up/down buttons, retains focus, and rolls back on failure", async () => {
    let resolveMove!: (ok: boolean) => void;
    const onMove = mock(
      () =>
        new Promise<boolean>((resolve) => {
          resolveMove = resolve;
        })
    );
    await renderCards({
      reorder: {
        columnId: "trackNumber",
        onMove,
        onSetPlace: mock(async () => true),
      },
      peek: {
        ...peek,
        toPeekRow: (row) => ({
          ...peek.toPeekRow(row),
          trackNumber: (row as { trackNumber?: number }).trackNumber,
        }),
      },
      rowActions: { label: (row) => row.title },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reorder" }));

    const moveOneUp = screen.getByRole("button", { name: "Move One up" });
    const moveOneDown = screen.getByRole("button", { name: "Move One down" });
    const moveTwoUp = screen.getByRole("button", { name: "Move Two up" });
    const moveTwoDown = screen.getByRole("button", { name: "Move Two down" });

    expect(moveOneUp.hasAttribute("disabled")).toBe(true);
    expect(moveOneDown.hasAttribute("disabled")).toBe(false);
    expect(moveTwoUp.hasAttribute("disabled")).toBe(false);
    expect(moveTwoDown.hasAttribute("disabled")).toBe(true);
    expect(moveOneDown.className).toContain("size-11");

    // Move "One" down to the last slot -> optimistic reorder, aria-disabled lock,
    // and focus transfers to "Move One up" since "Move One down" is now disabled.
    moveOneDown.focus();
    fireEvent.click(moveOneDown);

    expect(onMove).toHaveBeenCalledWith(10, 11);
    expect(rowItems().map((item) => item.textContent)).toEqual([
      "#1Two",
      "#2One",
    ]);
    const nextMoveOneUp = screen.getByRole("button", { name: "Move One up" });
    expect(nextMoveOneUp.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(nextMoveOneUp);

    // Resolving false rolls back the optimistic order and clears the pending lock.
    await act(async () => {
      resolveMove(false);
    });

    expect(rowItems().map((item) => item.textContent)).toEqual(["One", "Two"]);
    expect(
      screen
        .getByRole("button", { name: "Move One down" })
        .getAttribute("aria-disabled")
    ).toBeNull();
  });

  it("offers Move down, Set track #, Priority, Labels, and Artists in RowActionSheet", async () => {
    const onSetPlace = mock(async () => true);
    const onBulkSetLabels = mock(async () => ({ ok: true as const }));
    await renderCards({
      reorder: {
        columnId: "trackNumber",
        onMove: mock(async () => true),
        onSetPlace,
      },
      rowActions: { label: (row) => row.title },
      bulkPriorityLevels: [
        {
          id: 9,
          name: "Urgent",
          colour: "var(--ink-soft)",
          rank: 3,
          isDefault: false,
        } as never,
      ],
      bulkLabels: [
        {
          id: 4,
          name: "Single",
          // eslint-disable-next-line no-restricted-syntax -- fixture colourHex
          colourHex: "#336699",
          projectId: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      onBulkSetLabels,
      editableCells: {
        title: { type: "text" },
        priority: { type: "priority", priorityLevels: [] },
        artists: { type: "list", suggestions: ["Mara"] },
      },
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for row One" })
      );
    });

    expect(screen.getByRole("button", { name: "Set priority" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Labels" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Artists" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move down" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Set track #" }));
    const numInput = screen.getByLabelText("Track number");
    fireEvent.change(numInput, { target: { value: "2" } });
    await act(async () => {
      fireEvent.submit(numInput.closest("form")!);
    });

    expect(onSetPlace).toHaveBeenCalledWith(10, 2);
  });
});
