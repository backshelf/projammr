import type { Status } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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

const { BoardView, boardCollisionDetection, resolveBoardDropStatusId } =
  await import("./BoardView");

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

type Row = { id: number; title: string; status?: Status | null };

const STATUSES: Status[] = [
  {
    id: 1,
    projectId: 1,
    name: "Idea",
    percentage: 10,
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
      screen.getByRole("button", { name: "Change status" }).textContent
    ).toMatch(/idea/i);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change status" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Mixing" }));
    });

    expect(onMoveCard).toHaveBeenCalledWith(20, 2);
    expect(
      screen.getByRole("button", { name: "Change status" }).textContent
    ).toMatch(/mixing/i);

    shouldSucceed = false;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change status" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Idea" }));
    });

    expect(
      screen.getByRole("button", { name: "Change status" }).textContent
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

  it("renders board card cover thumbnails lazily with async decoding and explicit 32px dimensions", async () => {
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
            image: "images/cover.png",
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
    expect(img?.getAttribute("width")).toBe("32");
    expect(img?.getAttribute("height")).toBe("32");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
  });
});
