import type { Status } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: mock(() => {}),
    replace: mock(() => {}),
    refresh: mock(() => {}),
  }),
  usePathname: () => "/project/1/track/all",
  useParams: () => ({ projectId: "1", route: ["track", "all"] }),
  useSearchParams: () => new URLSearchParams("view=board"),
}));

const actualDndKit = await import("@dnd-kit/core");
const {
  DndContext: RealDndContext,
  useDroppable: realUseDroppable,
  useDraggable: realUseDraggable,
} = actualDndKit;
const actualMobileHook = await import("@workspace/ui/hooks/use-mobile");
const { useIsMobile: realUseIsMobile } = actualMobileHook;
const actualCoarseHook = await import("@workspace/ui/hooks/use-coarse-pointer");
const { useCoarsePointer: realUseCoarsePointer } = actualCoarseHook;
const actualMotion = await import("@workspace/ui/lib/motion");
const RealMotionDiv = actualMotion.m.div;
const realMotionExports = { ...actualMotion };
const realMotionM = { ...actualMotion.m };
const realDndKitExports = { ...actualDndKit };
const realMobileExports = { ...actualMobileHook };
const realCoarseExports = { ...actualCoarseHook };

const columnRenders: number[] = [];
const cardRenders: number[] = [];
const setNodeRefCalls: Array<{
  id: string | number;
  node: HTMLElement | null;
}> = [];
const cardLayoutProps = new Map<
  number,
  { layout: unknown; layoutId: unknown }
>();
let isMobileHookCalls = 0;
let coarsePointerHookCalls = 0;
let latestDndHandlers: {
  onDragStart?: (event: unknown) => void;
  onDragEnd?: (event: unknown) => void;
  onDragCancel?: (event: unknown) => void;
} = {};

const wrappedSetNodeRefs = new WeakMap<
  (element: HTMLElement | null) => void,
  (element: HTMLElement | null) => void
>();

function resetRenderTelemetry() {
  columnRenders.length = 0;
  cardRenders.length = 0;
  setNodeRefCalls.length = 0;
  cardLayoutProps.clear();
  isMobileHookCalls = 0;
  coarsePointerHookCalls = 0;
}

mock.module("@dnd-kit/core", () => ({
  ...realDndKitExports,
  DndContext: (props: Parameters<typeof RealDndContext>[0]) => {
    latestDndHandlers = {
      onDragStart: props.onDragStart as ((event: unknown) => void) | undefined,
      onDragEnd: props.onDragEnd as ((event: unknown) => void) | undefined,
      onDragCancel: props.onDragCancel as
        ((event: unknown) => void) | undefined,
    };
    return <RealDndContext {...props} />;
  },
  useDroppable: (args: Parameters<typeof realUseDroppable>[0]) => {
    if (typeof args.id === "number") {
      columnRenders.push(args.id);
    }
    return realUseDroppable(args);
  },
  useDraggable: (args: Parameters<typeof realUseDraggable>[0]) => {
    cardRenders.push(Number(args.id));
    const result = realUseDraggable(args);
    let wrapped = wrappedSetNodeRefs.get(result.setNodeRef);
    if (!wrapped) {
      const original = result.setNodeRef;
      const id = args.id;
      wrapped = (node: HTMLElement | null) => {
        setNodeRefCalls.push({ id, node });
        original(node);
      };
      wrappedSetNodeRefs.set(original, wrapped);
    }
    return { ...result, setNodeRef: wrapped };
  },
}));

mock.module("@workspace/ui/hooks/use-mobile", () => ({
  ...realMobileExports,
  useIsMobile: () => {
    isMobileHookCalls += 1;
    return realUseIsMobile();
  },
}));

mock.module("@workspace/ui/hooks/use-coarse-pointer", () => ({
  ...realCoarseExports,
  useCoarsePointer: () => {
    coarsePointerHookCalls += 1;
    return realUseCoarsePointer();
  },
}));

const TrackedMotionDiv = ((props: Record<string, unknown>) => {
  const cardId = props["data-board-card-id"];
  if (typeof cardId === "number") {
    cardLayoutProps.set(cardId, {
      layout: props.layout,
      layoutId: props.layoutId,
    });
  }
  return <RealMotionDiv {...props} />;
}) as unknown as typeof RealMotionDiv;

mock.module("@workspace/ui/lib/motion", () => ({
  ...realMotionExports,
  m: {
    ...realMotionM,
    div: TrackedMotionDiv,
  },
}));

const { BoardView, boardCollisionDetection, resolveBoardDropStatusId } =
  await import("./BoardView");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  resetRenderTelemetry();
  latestDndHandlers = {};
});

type Row = { id: number; title: string; status?: Status | null };

const STATUSES: Status[] = [
  {
    id: 1,
    projectId: 1,
    name: "Idea",
    percentage: 10,
    rank: 0,
    description: null,
    colourHex: "var(--ink-soft)",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: 2,
    projectId: 1,
    name: "Mixing",
    percentage: 60,
    rank: 0,
    description: null,
    colourHex: "var(--ink-soft)",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

describe("BoardView", () => {
  it("loads a No status column (status=0), provides mobile column tabs, scopes touch-action to the drag handle, and moves cards via action menu", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 0) {
        return { rows: [{ id: 10, title: "Unset Track" }], rowCount: 1 };
      }
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Idea Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const onMoveCard = mock(async () => true);

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Unset Track");

    expect(fetchColumn).toHaveBeenCalledWith(0, 1);
    expect(screen.getByRole("tab", { name: /no status/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /idea/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /mixing/i })).toBeTruthy();

    // Mobile defaults to the first real status tab rather than "No status"
    expect(
      screen.getByRole("tab", { name: /idea/i }).getAttribute("aria-selected")
    ).toBe("true");
    expect(
      screen
        .getByRole("tab", { name: /no status/i })
        .getAttribute("aria-selected")
    ).toBe("false");

    const dragHandle = screen.getByRole("button", {
      name: "Drag Unset Track",
    });
    expect(dragHandle.style.touchAction).toBe("none");

    fireEvent.click(screen.getByRole("tab", { name: /mixing/i }));
    expect(
      screen.getByRole("tab", { name: /mixing/i }).getAttribute("aria-selected")
    ).toBe("true");

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Unset Track" })
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: /mixing/i }));
    });

    expect(onMoveCard).toHaveBeenCalledWith(10, 2);
  });

  it("updates row.status in PeekPanel after moving a card and reverts on failure", async () => {
    let shouldSucceed = true;
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return {
          rows: [{ id: 20, title: "Idea Track", status: STATUSES[0]! }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const onMoveCard = mock(async () => shouldSucceed);

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({
            id: row.id,
            title: row.title,
            status: row.status ?? null,
          })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
        />
      </MotionProvider>
    );

    const card = await screen.findByText("Idea Track");
    await act(async () => {
      fireEvent.click(card);
    });

    expect(
      screen.getByRole("button", { name: /change status/i }).textContent
    ).toMatch(/idea/i);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /change status/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Mixing" }));
    });

    expect(onMoveCard).toHaveBeenCalledWith(20, 2);
    expect(
      screen.getByRole("button", { name: /change status/i }).textContent
    ).toMatch(/mixing/i);

    shouldSucceed = false;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /change status/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Idea" }));
    });

    expect(
      screen.getByRole("button", { name: /change status/i }).textContent
    ).toMatch(/mixing/i);
  });

  it("wires WAI-ARIA tablist/tabpanel, roving tabindex with arrow keys, and droppable status tabs", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Idea Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Idea Track");

    const noStatusTab = screen.getByRole("tab", { name: /no status/i });
    const ideaTab = screen.getByRole("tab", { name: /idea/i });
    const mixingTab = screen.getByRole("tab", { name: /mixing/i });

    // Real status tabs are droppable targets; synthetic "No status" is not.
    expect(noStatusTab.getAttribute("data-droppable-tab")).toBeNull();
    expect(ideaTab.getAttribute("data-droppable-tab")).toBe("true");
    expect(mixingTab.getAttribute("data-droppable-tab")).toBe("true");

    // WAI-ARIA tabpanel wiring and roving tabindex.
    const panels = screen.getAllByRole("tabpanel");
    expect(panels).toHaveLength(3);
    const ideaPanelId = ideaTab.getAttribute("aria-controls");
    expect(ideaPanelId).toBeTruthy();
    const ideaPanel = panels.find((panel) => panel.id === ideaPanelId);
    expect(ideaPanel?.getAttribute("aria-labelledby")).toBe(ideaTab.id);

    expect(ideaTab.tabIndex).toBe(0);
    expect(noStatusTab.tabIndex).toBe(-1);
    expect(mixingTab.tabIndex).toBe(-1);

    fireEvent.keyDown(ideaTab, { key: "ArrowRight" });
    expect(mixingTab.getAttribute("aria-selected")).toBe("true");
    expect(mixingTab.tabIndex).toBe(0);
    expect(ideaTab.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(mixingTab);

    fireEvent.keyDown(mixingTab, { key: "Home" });
    expect(noStatusTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(noStatusTab);

    fireEvent.keyDown(noStatusTab, { key: "ArrowLeft" });
    expect(mixingTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(mixingTab);

    // Droppable status resolution supports both mobile tab droppables and columns.
    expect(
      resolveBoardDropStatusId({
        id: "tab-2",
        data: { current: { statusId: 2 } },
      } as never)
    ).toBe(2);
    expect(
      resolveBoardDropStatusId({
        id: 1,
        data: { current: undefined },
      } as never)
    ).toBe(1);

    // Collision detection prioritizes tab droppables under the pointer over columns.
    const collisions = boardCollisionDetection({
      active: { id: 20 } as never,
      collisionRect: {
        top: 0,
        left: 0,
        bottom: 60,
        right: 100,
        width: 100,
        height: 60,
      },
      droppableRects: new Map<
        string | number,
        {
          top: number;
          left: number;
          bottom: number;
          right: number;
          width: number;
          height: number;
        }
      >([
        [
          1,
          { top: 0, left: 0, bottom: 300, right: 300, width: 300, height: 300 },
        ],
        [
          "tab-2",
          { top: 0, left: 0, bottom: 44, right: 120, width: 120, height: 44 },
        ],
      ]),
      droppableContainers: [
        { id: 1, disabled: false, data: { current: { statusId: 1 } } },
        { id: "tab-2", disabled: false, data: { current: { statusId: 2 } } },
      ] as never,
      pointerCoordinates: { x: 40, y: 20 },
    });
    expect(collisions[0]?.id).toBe("tab-2");
  });

  it("opens a mobile bottom sheet with Move to status… on phone viewports", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Idea Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const onMoveCard = mock(async () => true);

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Idea Track");

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Idea Track" })
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Move to status…" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /mixing/i }));
    });

    expect(onMoveCard).toHaveBeenCalledWith(20, 2);
  });

  it("refetches on queryKey change, deduplicates load-more rows, and rolls back on rejected move", async () => {
    const fetchColumn = mock(async (statusId: number, page: number) => {
      if (statusId === 1) {
        if (page === 1) {
          return {
            rows: [
              { id: 101, title: "Alpha" },
              { id: 102, title: "Beta" },
            ],
            rowCount: 3,
          };
        }
        // Page 2 returns duplicate id 102 (shifted by drag/insert) plus new id 103.
        return {
          rows: [
            { id: 102, title: "Beta" },
            { id: 103, title: "Gamma" },
          ],
          rowCount: 3,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const onMoveCard = mock(async () => {
      throw new Error("network");
    });

    const view = render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
          queryKey="q=first"
        />
      </MotionProvider>
    );

    await screen.findByText("Alpha");
    expect(fetchColumn).toHaveBeenCalledWith(1, 1);

    // Load more deduplicates overlapping row id 102.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    });
    await screen.findByText("Gamma");
    expect(screen.getAllByText("Beta")).toHaveLength(1);

    // A rejected move rolls the card back into its original column.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Alpha" })
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: /mixing/i }));
    });
    await screen.findByText("Alpha");
    expect(screen.getByRole("tab", { name: /idea/i }).textContent).toContain(
      "3"
    );
    expect(screen.getByRole("tab", { name: /mixing/i }).textContent).toContain(
      "0"
    );

    // Changing queryKey refetches page 1 for every column.
    fetchColumn.mockClear();
    view.rerender(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
          queryKey="q=second"
        />
      </MotionProvider>
    );
    await act(async () => {});
    expect(fetchColumn).toHaveBeenCalledWith(0, 1);
    expect(fetchColumn).toHaveBeenCalledWith(1, 1);
    expect(fetchColumn).toHaveBeenCalledWith(2, 1);
  });

  it("renders 64px lazy-loaded card thumbnails with async decoding and explicit 32px dimensions", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Cover Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const { container } = render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({
            id: row.id,
            title: row.title,
            image: "./images/board-cover.jpg",
          })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Cover Track");
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/media/images/board-cover.jpg?w=64");
    expect(img?.getAttribute("width")).toBe("32");
    expect(img?.getAttribute("height")).toBe("32");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
  });

  it("renders three loading skeletons per column and hides zero counts while initial fetches are pending", async () => {
    const resolvers = new Map<
      number,
      (value: { rows: Row[]; rowCount: number }) => void
    >();
    const fetchColumn = mock(
      (statusId: number) =>
        new Promise<{ rows: Row[]; rowCount: number }>((resolve) => {
          resolvers.set(statusId, resolve);
        })
    );

    const { container } = render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    // 3 columns (No status, Idea, Mixing) × 3 skeleton cards each = 9 skeletons
    const skeletons = container.querySelectorAll(
      '[data-slot="board-card-skeleton"]'
    );
    expect(skeletons).toHaveLength(9);
    for (const skeleton of skeletons) {
      expect(skeleton.getAttribute("aria-hidden")).toBe("true");
    }

    // Header counts render skeletons rather than misleading "0"
    expect(
      container.querySelectorAll('[data-slot="board-column-count-skeleton"]')
    ).toHaveLength(3);
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getByRole("tab", { name: /idea/i }).textContent).toContain(
      "—"
    );

    // Resolve all columns and verify skeletons clear and real counts appear
    await act(async () => {
      resolvers.get(0)?.({ rows: [], rowCount: 0 });
      resolvers.get(1)?.({
        rows: [{ id: 1, title: "Midnight Static" }],
        rowCount: 1,
      });
      resolvers.get(2)?.({ rows: [], rowCount: 0 });
    });

    await screen.findByText("Midnight Static");
    expect(
      container.querySelectorAll('[data-slot="board-card-skeleton"]')
    ).toHaveLength(0);
    expect(
      container.querySelectorAll('[data-slot="board-column-count-skeleton"]')
    ).toHaveLength(0);
    expect(screen.getByRole("tab", { name: /idea/i }).textContent).toContain(
      "1"
    );
  });

  it("shows an inline error card on page 1 ActionError or rejection and retries back through skeletons", async () => {
    let mixingAttempt = 0;
    let resolveRetry:
      ((value: { rows: Row[]; rowCount: number }) => void) | null = null;

    const fetchColumn = mock((statusId: number) => {
      if (statusId === 0) {
        return Promise.reject(new Error("Connection dropped."));
      }
      if (statusId === 1) {
        return Promise.resolve({
          rows: [{ id: 10, title: "Glass Harbor" }],
          rowCount: 1,
        });
      }
      mixingAttempt += 1;
      if (mixingAttempt === 1) {
        return Promise.resolve({ error: "Network request failed." });
      }
      return new Promise<{ rows: Row[]; rowCount: number }>((resolve) => {
        resolveRetry = resolve;
      });
    });

    const { container } = render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Glass Harbor");

    // Both rejected (No status) and ActionError (Mixing) columns render alerts, never empty-state copy
    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(screen.getByText("Couldn't load Mixing tracks")).toBeTruthy();
    expect(screen.getByText("Network request failed.")).toBeTruthy();
    expect(screen.getByText("Connection dropped.")).toBeTruthy();
    expect(screen.queryByText("No mixing items")).toBeNull();
    expect(screen.queryByText("No items without a status")).toBeNull();

    // Clicking Retry on Mixing transitions it back to 3 loading skeletons
    const mixingPanel = screen
      .getByText("Couldn't load Mixing tracks")
      .closest('[role="tabpanel"]')!;
    const retryBtn = mixingPanel.querySelector("button")!;
    expect(retryBtn.textContent).toBe("Retry");

    await act(async () => {
      fireEvent.click(retryBtn);
    });

    expect(
      mixingPanel.querySelectorAll('[data-slot="board-card-skeleton"]')
    ).toHaveLength(3);
    expect(fetchColumn).toHaveBeenCalledWith(2, 1);

    // Resolving the retry renders the recovered card
    await act(async () => {
      resolveRetry?.({
        rows: [{ id: 22, title: "Velvet Echo" }],
        rowCount: 1,
      });
    });

    await screen.findByText("Velvet Echo");
    expect(
      container.querySelectorAll('[data-slot="board-card-skeleton"]')
    ).toHaveLength(0);
  });

  it("keeps failed columns visible when defaultHideEmpty is enabled and excludes them from empty count", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 0) {
        return { rows: [], rowCount: 0 };
      }
      if (statusId === 1) {
        return { rows: [{ id: 10, title: "Idea Track" }], rowCount: 1 };
      }
      return { error: "Upstream timeout." };
    });

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
          defaultHideEmpty
        />
      </MotionProvider>
    );

    await screen.findByText("Idea Track");
    await screen.findByText("Couldn't load Mixing tracks");

    // Only "No status" (loaded with 0 rows) is hidden; failed "Mixing" stays visible
    expect(
      screen.getByRole("button", { name: "Show 1 empty column" })
    ).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /no status/i })).toBeNull();
    expect(screen.getByRole("tab", { name: /mixing/i })).toBeTruthy();
  });

  it("loads a column's next page as its end scrolls into view", async () => {
    let reach: (() => void) | undefined;
    stubGlobal(
      "IntersectionObserver",
      class {
        constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
          reach = () => report([{ isIntersecting: true }]);
        }
        observe() {}
        disconnect() {}
      }
    );
    const fetchColumn = mock(async (statusId: number, page: number) =>
      statusId === 1
        ? { rows: [{ id: page, title: `Page ${page}` }], rowCount: 2 }
        : { rows: [], rowCount: 0 }
    );
    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );
    await screen.findByText("Page 1");
    await waitFor(() => expect(reach).toBeDefined());
    await act(async () => reach?.());
    expect(await screen.findByText("Page 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
  });

  it("keeps loaded cards and renders LoadMoreRetry when a page 2 fetch fails", async () => {
    // Nothing scrolls here; the button is what asks for page 2.
    stubGlobal("IntersectionObserver", undefined);
    let page2Attempt = 0;
    const fetchColumn = mock(async (statusId: number, page: number) => {
      if (statusId === 1) {
        if (page === 1) {
          return {
            rows: [
              { id: 101, title: "Alpha" },
              { id: 102, title: "Beta" },
            ],
            rowCount: 3,
          };
        }
        page2Attempt += 1;
        if (page2Attempt === 1) {
          return { error: "Page 2 failed." };
        }
        return {
          rows: [{ id: 103, title: "Gamma" }],
          rowCount: 3,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Alpha");
    expect(screen.getByText("Beta")).toBeTruthy();

    // Trigger page 2 fetch which fails
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    });

    // Loaded cards remain visible and LoadMoreRetry replaces Load more
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.getByText("Couldn't load more rows")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();

    // Clicking Retry fetches page 2 (not page 3) and appends Gamma
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });

    await screen.findByText("Gamma");
    expect(fetchColumn).toHaveBeenCalledWith(1, 2);
    expect(fetchColumn).not.toHaveBeenCalledWith(1, 3);
    expect(screen.queryByText("Couldn't load more rows")).toBeNull();
  });

  it("scopes scroll snapping to mobile, omits content-visibility:auto on columns, and adapts whole-card drag to pointer type", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Idea Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const { container, unmount } = render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Idea Track");

    const scroller = container.querySelector(".overflow-x-auto.pb-4");
    expect(scroller?.className).toContain("md:snap-none");

    for (const panel of screen.getAllByRole("tabpanel")) {
      expect(panel.className).not.toContain("content-visibility");
    }

    const card = screen.getByRole("article", { name: "Idea Track" });
    expect(card.className).toContain("cursor-grab");
    expect(card.style.transform).toBe("");

    unmount();

    // On coarse pointers, whole-card drag listeners stay off the card body
    // while the grip handle retains touch-action: none.
    stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={mock(async () => true)}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await screen.findByText("Idea Track");
    const coarseCard = screen.getByRole("article", { name: "Idea Track" });
    expect(coarseCard.className).not.toContain("cursor-grab");
    expect(
      screen.getByRole("button", { name: "Drag Idea Track" }).style.touchAction
    ).toBe("none");
  });

  it("supports roving tabindex, arrow/hjkl navigation, Enter/o peek, and yields to peek panel and dropdown menus", async () => {
    const { CommandRegistry } = await import("@/components/commands/provider");
    const { BOARD_COMMANDS } = await import("@/components/commands/board");
    const { PEEK_COMMANDS } = await import("@/components/commands/peek");

    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return {
          rows: [
            { id: 11, title: "Idea One" },
            { id: 12, title: "Idea Two" },
          ],
          rowCount: 2,
        };
      }
      if (statusId === 2) {
        return {
          rows: [{ id: 21, title: "Mixing One" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    render(
      <CommandRegistry
        commands={[...BOARD_COMMANDS, ...PEEK_COMMANDS]}
        context={{} as never}
      >
        <MotionProvider>
          <BoardView<Row>
            statuses={STATUSES}
            fetchColumn={fetchColumn}
            toCard={(row) => ({ id: row.id, title: row.title })}
            toPeekRow={(row) => ({ id: row.id, title: row.title })}
            href={(row) => `/project/1/track/${row.id}`}
            onMoveCard={mock(async () => true)}
            entityLabel="track"
          />
        </MotionProvider>
      </CommandRegistry>
    );

    await screen.findByText("Mixing One");

    const ideaOne = screen.getByRole("article", { name: "Idea One" });
    const ideaTwo = screen.getByRole("article", { name: "Idea Two" });
    const mixingOne = screen.getByRole("article", { name: "Mixing One" });

    // Single tab stop across all desktop cards; internal buttons are -1.
    expect(ideaOne.tabIndex).toBe(0);
    expect(ideaTwo.tabIndex).toBe(-1);
    expect(mixingOne.tabIndex).toBe(-1);
    expect(screen.getByRole("button", { name: "Drag Idea One" }).tabIndex).toBe(
      -1
    );
    expect(
      screen.getByRole("button", { name: "Actions for Idea One" }).tabIndex
    ).toBe(-1);

    const pressOnActive = (key: string, shiftKey = false) => {
      const target = document.activeElement ?? window;
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, shiftKey, bubbles: true })
      );
    };

    await act(async () => {
      ideaOne.focus();
    });
    expect(document.activeElement).toBe(ideaOne);

    // Down / up with ArrowDown, k, j
    await act(async () => {
      pressOnActive("ArrowDown");
    });
    expect(document.activeElement).toBe(ideaTwo);
    expect(ideaTwo.tabIndex).toBe(0);
    expect(ideaOne.tabIndex).toBe(-1);

    await act(async () => {
      pressOnActive("k");
    });
    expect(document.activeElement).toBe(ideaOne);

    await act(async () => {
      pressOnActive("j");
    });
    expect(document.activeElement).toBe(ideaTwo);

    // Right / left with l and ArrowLeft (clamps row index in shorter column)
    await act(async () => {
      pressOnActive("l");
    });
    expect(document.activeElement).toBe(mixingOne);

    await act(async () => {
      pressOnActive("h");
    });
    expect(document.activeElement).toBe(ideaOne);

    // Dropdown menu yields BOARD_SCOPE so arrow keys don't move board focus.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Idea One" })
      );
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    });
    expect(ideaOne.tabIndex).toBe(0);
    // Close dropdown menu by clicking trigger again.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Idea One" })
      );
    });

    // Enter opens PeekPanel for the focused card, and BOARD_SCOPE yields to PEEK_SCOPE.
    await act(async () => {
      ideaOne.focus();
    });
    await act(async () => {
      pressOnActive("Enter");
    });
    expect(screen.getByRole("link", { name: "Open full page" })).toBeTruthy();

    // While PeekPanel is open, ArrowRight steps the peek panel to Idea Two.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(
      screen.getByRole("link", { name: "Open full page" }).getAttribute("href")
    ).toBe("/project/1/track/12");

    // Closing PeekPanel restores BOARD_SCOPE so `o` opens PeekPanel again.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    });
    await act(async () => {
      ideaTwo.focus();
    });
    await act(async () => {
      pressOnActive("o");
    });
    expect(
      screen.getByRole("link", { name: "Open full page" }).getAttribute("href")
    ).toBe("/project/1/track/12");
  });

  it("moves focused cards with Shift+ArrowRight/Left, respects canEdit, and preserves focus on success and rollback", async () => {
    const { CommandRegistry } = await import("@/components/commands/provider");
    const { BOARD_COMMANDS } = await import("@/components/commands/board");

    let shouldSucceed = true;
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 1) {
        return { rows: [{ id: 20, title: "Idea Track" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const onMoveCard = mock(async () => shouldSucceed);

    const view = render(
      <CommandRegistry commands={BOARD_COMMANDS} context={{} as never}>
        <MotionProvider>
          <BoardView<Row>
            statuses={STATUSES}
            fetchColumn={fetchColumn}
            toCard={(row) => ({ id: row.id, title: row.title })}
            toPeekRow={(row) => ({ id: row.id, title: row.title })}
            href={(row) => `/project/1/track/${row.id}`}
            onMoveCard={onMoveCard}
            entityLabel="track"
          />
        </MotionProvider>
      </CommandRegistry>
    );

    await screen.findByText("Idea Track");

    const pressOnActive = (key: string, shiftKey = false) => {
      const target = document.activeElement ?? window;
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, shiftKey, bubbles: true })
      );
    };

    const card = screen.getByRole("article", { name: "Idea Track" });
    await act(async () => {
      card.focus();
    });

    // Cannot move left into synthetic "No status" column.
    await act(async () => {
      pressOnActive("ArrowLeft", true);
    });
    expect(onMoveCard).not.toHaveBeenCalled();

    // Shift+ArrowRight moves Idea Track -> Mixing and keeps focus on the card.
    await act(async () => {
      pressOnActive("ArrowRight", true);
    });
    expect(onMoveCard).toHaveBeenCalledWith(20, 2);
    const movedCard = screen.getByRole("article", { name: "Idea Track" });
    expect(document.activeElement).toBe(movedCard);

    // Failed Shift+ArrowLeft rolls back to Idea and keeps focus on the card.
    shouldSucceed = false;
    await act(async () => {
      pressOnActive("ArrowLeft", true);
    });
    expect(onMoveCard).toHaveBeenCalledWith(20, 1);
    const rolledBackCard = screen.getByRole("article", { name: "Idea Track" });
    expect(document.activeElement).toBe(rolledBackCard);

    // When canEdit is false, Shift+ArrowLeft/Right do nothing.
    onMoveCard.mockClear();
    view.rerender(
      <CommandRegistry commands={BOARD_COMMANDS} context={{} as never}>
        <MotionProvider>
          <BoardView<Row>
            statuses={STATUSES}
            fetchColumn={fetchColumn}
            toCard={(row) => ({ id: row.id, title: row.title })}
            toPeekRow={(row) => ({ id: row.id, title: row.title })}
            href={(row) => `/project/1/track/${row.id}`}
            onMoveCard={onMoveCard}
            entityLabel="track"
            canEdit={false}
          />
        </MotionProvider>
      </CommandRegistry>
    );
    await act(async () => {
      screen.getByRole("article", { name: "Idea Track" }).focus();
    });
    await act(async () => {
      pressOnActive("ArrowLeft", true);
      pressOnActive("ArrowRight", true);
    });
    expect(onMoveCard).not.toHaveBeenCalled();
  });

  it("isolates column and card renders across focus navigation, PeekPanel, dropdown menus, and drag start while hoisting viewport hooks", async () => {
    const { CommandRegistry } = await import("@/components/commands/provider");
    const { BOARD_COMMANDS } = await import("@/components/commands/board");
    const { PEEK_COMMANDS } = await import("@/components/commands/peek");

    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 0) {
        return {
          rows: [{ id: 1, title: "Unset One" }],
          rowCount: 1,
        };
      }
      if (statusId === 1) {
        return {
          rows: [
            { id: 11, title: "Idea One" },
            { id: 12, title: "Idea Two" },
            { id: 13, title: "Idea Three" },
          ],
          rowCount: 3,
        };
      }
      return {
        rows: [
          { id: 21, title: "Mixing One" },
          { id: 22, title: "Mixing Two" },
        ],
        rowCount: 2,
      };
    });

    const toCard = (row: Row) => ({ id: row.id, title: row.title });
    const toPeekRow = (row: Row) => ({ id: row.id, title: row.title });
    const href = (row: Row) => `/project/1/track/${row.id}`;
    const onMoveCard = mock(async () => true);

    render(
      <CommandRegistry
        commands={[...BOARD_COMMANDS, ...PEEK_COMMANDS]}
        context={{} as never}
      >
        <MotionProvider>
          <BoardView<Row>
            statuses={STATUSES}
            fetchColumn={fetchColumn}
            toCard={toCard}
            toPeekRow={toPeekRow}
            href={href}
            onMoveCard={onMoveCard}
            entityLabel="track"
          />
        </MotionProvider>
      </CommandRegistry>
    );

    await Promise.all([
      screen.findByText("Unset One"),
      screen.findByText("Idea Three"),
      screen.findByText("Mixing Two"),
    ]);

    // Layout projection starts disabled on all mounted cards.
    for (const cardId of [1, 11, 12, 13, 21, 22]) {
      expect(cardLayoutProps.get(cardId)).toEqual({
        layout: false,
        layoutId: undefined,
      });
    }

    const pressOnActive = (key: string) => {
      const target = document.activeElement ?? window;
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true })
      );
    };

    const unsetOne = screen.getByRole("article", { name: "Unset One" });
    await act(async () => {
      unsetOne.focus();
    });

    // Moving focus across columns re-renders at most 2 columns and 2 cards,
    // and never detaches/re-attaches draggable refs.
    resetRenderTelemetry();
    await act(async () => {
      pressOnActive("ArrowRight");
    });
    expect(new Set(columnRenders).size).toBeLessThanOrEqual(2);
    expect(columnRenders).toHaveLength(2);
    expect(new Set(cardRenders).size).toBeLessThanOrEqual(2);
    expect(cardRenders).toHaveLength(2);
    expect(setNodeRefCalls).toHaveLength(0);
    // Viewport/pointer hooks are hoisted to BoardView (1 call per BoardView render, not per card).
    expect(isMobileHookCalls).toBe(1);
    expect(coarsePointerHookCalls).toBe(1);

    // Moving focus within a single column re-renders only 1 column and 2 cards.
    resetRenderTelemetry();
    await act(async () => {
      pressOnActive("ArrowDown");
    });
    expect(columnRenders).toEqual([1]);
    expect(cardRenders.sort((a, b) => a - b)).toEqual([11, 12]);
    expect(setNodeRefCalls).toHaveLength(0);

    // Opening and closing PeekPanel triggers zero BoardCard renders and zero setNodeRef calls.
    resetRenderTelemetry();
    await act(async () => {
      pressOnActive("Enter");
    });
    expect(screen.getByRole("link", { name: "Open full page" })).toBeTruthy();
    expect(columnRenders).toHaveLength(0);
    expect(cardRenders).toHaveLength(0);
    expect(setNodeRefCalls).toHaveLength(0);

    resetRenderTelemetry();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    });
    expect(columnRenders).toHaveLength(0);
    expect(cardRenders).toHaveLength(0);
    expect(setNodeRefCalls).toHaveLength(0);

    // Opening and closing a card dropdown menu triggers zero BoardCard renders and zero setNodeRef calls.
    resetRenderTelemetry();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Idea Two" })
      );
    });
    expect(columnRenders).toHaveLength(0);
    expect(cardRenders).toHaveLength(0);
    expect(setNodeRefCalls).toHaveLength(0);

    resetRenderTelemetry();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Idea Two" })
      );
    });
    expect(columnRenders).toHaveLength(0);
    expect(cardRenders).toHaveLength(0);
    expect(setNodeRefCalls).toHaveLength(0);

    // Starting a drag does not re-render stationary cards, does not re-attach setNodeRef,
    // and keeps layout={false} on stationary cards.
    resetRenderTelemetry();
    await act(async () => {
      latestDndHandlers.onDragStart?.({
        active: { id: 11, data: { current: { statusId: 1 } } },
      });
    });
    expect(columnRenders).toHaveLength(0);
    expect(cardRenders).toHaveLength(0);
    expect(setNodeRefCalls).toHaveLength(0);
    expect(cardLayoutProps.size).toBe(0);

    await act(async () => {
      latestDndHandlers.onDragCancel?.({});
    });
  });

  it("scopes Framer Motion layout projection to columns involved in a cross-column card move", async () => {
    const fetchColumn = mock(async (statusId: number) => {
      if (statusId === 0) {
        return { rows: [{ id: 1, title: "Unset One" }], rowCount: 1 };
      }
      if (statusId === 1) {
        return {
          rows: [
            { id: 11, title: "Idea One" },
            { id: 12, title: "Idea Two" },
          ],
          rowCount: 2,
        };
      }
      return { rows: [{ id: 21, title: "Mixing One" }], rowCount: 1 };
    });
    const onMoveCard = mock(async () => true);

    render(
      <MotionProvider>
        <BoardView<Row>
          statuses={STATUSES}
          fetchColumn={fetchColumn}
          toCard={(row) => ({ id: row.id, title: row.title })}
          toPeekRow={(row) => ({ id: row.id, title: row.title })}
          href={(row) => `/project/1/track/${row.id}`}
          onMoveCard={onMoveCard}
          entityLabel="track"
        />
      </MotionProvider>
    );

    await Promise.all([
      screen.findByText("Unset One"),
      screen.findByText("Idea One"),
      screen.findByText("Mixing One"),
    ]);
    // The cards are in the document before the board's passive effects have run,
    // and the drag handler reads the columns through a ref one of them sets.
    await act(async () => {});
    resetRenderTelemetry();

    // Move card 11 from Idea (1) to Mixing (2) via drag-and-drop end handler.
    await act(async () => {
      latestDndHandlers.onDragEnd?.({
        active: { id: 11, data: { current: { statusId: 1 } } },
        over: { id: 2, data: { current: { statusId: 2 } } },
      });
    });

    expect(onMoveCard).toHaveBeenCalledWith(11, 2);
    // Uninvolved column (No status = 0) did not re-render.
    expect(columnRenders).not.toContain(0);
    expect(cardRenders).not.toContain(1);
    // Source (1) and target (2) column cards enabled layout projection for the move.
    expect(cardLayoutProps.get(11)).toEqual({
      layout: true,
      layoutId: "board-card-11",
    });
    expect(cardLayoutProps.get(12)).toEqual({
      layout: true,
      layoutId: "board-card-12",
    });
    expect(cardLayoutProps.get(21)).toEqual({
      layout: true,
      layoutId: "board-card-21",
    });
    // Counts updated accurately.
    expect(screen.getByRole("tab", { name: /idea/i }).textContent).toContain(
      "1"
    );
    expect(screen.getByRole("tab", { name: /mixing/i }).textContent).toContain(
      "2"
    );
  });
});
