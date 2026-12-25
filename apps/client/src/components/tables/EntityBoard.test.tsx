import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import { effectiveSettings } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import type { SavedView, Status } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

mock.module("server-only", () => ({}));
const routerRefresh = mock();
let mockSearch = "view=board";
mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: mock(),
    replace: mock(),
    refresh: routerRefresh,
  }),
  usePathname: () => "/project/1/track/all",
  useParams: () => ({ projectId: "1", route: ["track", "all"] }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}));
const patchApi = mock(async () => ({
  data: { id: 50, statusId: 1 },
  response: new Response(null, { status: 200 }),
}));
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: mock(),
    POST: mock(),
    PATCH: patchApi,
    PUT: mock(),
    DELETE: mock(),
  },
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({}),
}));
mock.module("@/components/music-player/PlayList", () => ({
  TrackPlayList: ({ children }: ComponentProps<"div">) => children,
}));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: () => null,
}));

const createTrack = mock<(draft: Record<string, unknown>) => Promise<boolean>>(
  async () => true
);
const archiveRun = mock<(selection: unknown) => Promise<unknown>>(async () => ({
  ok: true as const,
  message: "Archived",
}));

const fetchTracksPageMock = mock(
  async (
    _projectId: number,
    query: { status?: number; filters?: Record<string, unknown> }
  ) => {
    if (query.status === 2) {
      return {
        rows: [
          {
            id: 50,
            title: "Shelved Demo",
            artists: [],
            priority: { id: 1, name: "Normal", rank: 1, colour: null },
            status: {
              id: 2,
              name: "Shelved",
              percentage: 20,
              colourHex: "var(--ink-soft)",
            },
            collections: [],
            labels: [],
            relations: [],
            sessions: [],
            explicit: false,
            archivedAt: null,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }
);

// Held still, as a kind's own memos hold theirs.
const PARTS = {
  columns: [
    { id: "play" },
    { id: "title", header: "Title", accessorKey: "title" },
    { id: "status", header: "Status", accessorKey: "status" },
    { id: "lastSaveAt", header: "Last save", accessorKey: "lastSaveAt" },
    {
      id: "lastActivityAt",
      header: "Last activity",
      accessorKey: "lastActivityAt",
    },
    {
      id: "labels",
      header: "Labels",
      accessorKey: "labels",
      enableSorting: false,
    },
  ],
  newRow: {
    entityLabel: "track",
    defaults: { artists: "Ana" },
    fields: {
      title: { type: "text", required: true },
      artists: { type: "list" },
      status: { type: "number" },
    },
    onCreate: createTrack,
  },
  actions: [
    {
      id: "archive",
      label: "Archive",
      offered: () => true,
      run: archiveRun,
    },
  ],
  filterColumns: [
    {
      id: "priority",
      label: "Priority",
      param: "priority",
      options: [{ value: "1", label: "High" }],
    },
    {
      id: "status",
      label: "Status",
      param: "status",
      options: [{ value: "2", label: "Shelved" }],
    },
  ],
};

mock.module("@/entities/tables", () => ({
  entityTable: () => ({
    kind: "track",
    identityField: "title",
    href: (row: { id: number }) => `/project/1/track/${row.id}`,
    toPeekRow: (row: { id: number; title: string }) => ({
      id: row.id,
      title: row.title,
    }),
    useParts: () => PARTS,
    board: {
      fetchPage: fetchTracksPageMock,
      toCard: (row: { id: number; title: string }) => ({
        id: row.id,
        title: row.title,
      }),
    },
  }),
}));

const { CopyTextProvider } =
  await import("@/components/copy-text/CopyTextProvider");
const { EntityBoard } = await import("./EntityBoard");

const STATUSES: Status[] = [
  {
    id: 1,
    projectId: 1,
    name: "To Do",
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
    name: "Shelved",
    percentage: 20,
    rank: 0,
    description: null,
    colourHex: "var(--ink-soft)",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const SAVED_VIEWS: SavedView[] = [
  {
    id: 10,
    name: "Mixing pass",
    kind: "track",
    config: { query: "priority=1" },
    shared: false,
    ownerId: "u1",
    owner: { id: "u1", name: "Ana" },
    canShare: true,
    canDelete: true,
  } as unknown as SavedView,
];

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <SettingsProvider initial={effectiveSettings({}, "v1")}>
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <CopyTextProvider>
          <MotionProvider>{children}</MotionProvider>
        </CopyTextProvider>
      </PoliciesProvider>
    </SettingsProvider>
  );
}

afterEach(() => {
  cleanup();
  createTrack.mockClear();
  archiveRun.mockClear();
  fetchTracksPageMock.mockClear();
  routerRefresh.mockClear();
  patchApi.mockClear();
});

describe("EntityBoard", () => {
  it("mounts Search, Filter, and Saved Views toolbar in board mode and collapses empty leading status columns behind a toggle", async () => {
    render(
      <EntityBoard
        kind="track"
        projectId={1}
        statuses={STATUSES}
        savedViews={SAVED_VIEWS}
        me="u1"
      />,
      { wrapper: Wrapper }
    );

    await screen.findByText("Shelved Demo");

    // Shared Search, Filter (non-status), and Saved Views controls are mounted.
    expect(
      screen.getByRole("searchbox", { name: "Search the board" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /priority/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^status$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /views/i })).toBeTruthy();

    // Empty leading columns ("No status", "To Do") are collapsed by default.
    await waitFor(() => {
      expect(screen.queryByText("To Do")).toBeNull();
      expect(screen.queryByText("No status")).toBeNull();
    });

    const showEmpty = screen.getByRole("button", {
      name: "Show 2 empty columns",
    });
    expect(showEmpty.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      fireEvent.click(showEmpty);
    });

    expect(screen.getAllByText("To Do").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No status").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: "Hide empty columns" })
    ).toBeTruthy();
  });

  it("drops initial server table filters when clicking Reset while keeping non-table route params", async () => {
    const setUrl = (url: string) =>
      (
        window as unknown as { happyDOM: { setURL: (url: string) => void } }
      ).happyDOM.setURL(url);
    mockSearch = "view=board&q=ambient&priority=1&archived=only";
    setUrl(`http://localhost/project/1/track/all?${mockSearch}`);
    try {
      render(
        <EntityBoard
          kind="track"
          projectId={1}
          statuses={STATUSES}
          savedViews={SAVED_VIEWS}
          filters={{ q: "ambient", priority: "1", archived: "only" }}
          me="u1"
        />,
        { wrapper: Wrapper }
      );

      await screen.findByText("Shelved Demo");
      const resetButton = screen.getByRole("button", { name: /reset/i });
      fetchTracksPageMock.mockClear();

      await act(async () => {
        fireEvent.click(resetButton);
      });

      await waitFor(() => {
        expect(fetchTracksPageMock).toHaveBeenCalled();
      });

      const lastQuery = fetchTracksPageMock.mock.calls.at(-1)?.[1];
      expect(lastQuery?.filters).toEqual({ archived: "only" });
    } finally {
      mockSearch = "view=board";
      setUrl("about:blank");
    }
  });

  it("moves a card to a new status without triggering an immediate full-route refresh", async () => {
    const { onInvalidated } = await import("@/lib/mutation");
    let rollupNotified = 0;
    const unsubscribe = onInvalidated("status-rollup", () => rollupNotified++);

    try {
      render(
        <EntityBoard
          kind="track"
          projectId={1}
          statuses={STATUSES}
          savedViews={SAVED_VIEWS}
          me="u1"
        />,
        { wrapper: Wrapper }
      );

      await screen.findByText("Shelved Demo");
      await act(async () => {
        fireEvent.click(screen.getByText("Shelved Demo"));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /change status/i }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("option", { name: "To Do" }));
      });

      await waitFor(() => {
        expect(patchApi).toHaveBeenCalledTimes(1);
      });
      expect(rollupNotified).toBe(1);
      expect(routerRefresh).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  async function renderBoard() {
    render(
      <EntityBoard
        kind="track"
        projectId={1}
        statuses={STATUSES}
        savedViews={SAVED_VIEWS}
        me="u1"
      />,
      { wrapper: Wrapper }
    );
    await screen.findByText("Shelved Demo");
    fetchTracksPageMock.mockClear();
  }

  it("adds a track to a column with that column's status, and is ready for the next", async () => {
    await renderBoard();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Add track to Shelved" })
      );
    });
    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: "New track in Shelved",
    });
    fireEvent.change(input, { target: { value: "Night Bus" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(createTrack).toHaveBeenCalledWith({
      title: "Night Bus",
      artists: ["Ana"],
      status: 2,
    });
    // Only the column it went into is read again.
    expect(
      fetchTracksPageMock.mock.calls.map(([, query]) => query.status)
    ).toEqual([2]);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("keeps the title when the track could not be created", async () => {
    createTrack.mockResolvedValueOnce(false);
    await renderBoard();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Add track to Shelved" })
      );
    });
    const input = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.change(input, { target: { value: "Night Bus" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(input.value).toBe("Night Bus");
  });

  it("gives a card the list's row menu, and reads the board again after an archive", async () => {
    await renderBoard();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Shelved Demo" })
      );
    });
    const items = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.trim());
    for (const name of [
      "Play",
      "Open",
      "Open in side panel",
      "Set status",
      "Rename",
      "Archive",
      "Move to project…",
      "Delete",
    ]) {
      expect(items).toContain(name);
    }

    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    });
    expect(archiveRun).toHaveBeenCalledWith({ ids: [50] });
    await waitFor(() => expect(fetchTracksPageMock).toHaveBeenCalled());
  });

  it("names the order the cards are in and offers the sortable columns", async () => {
    await renderBoard();
    const trigger = screen.getByRole("button", { name: /Sort: Last activity/ });
    await act(async () => {
      fireEvent.click(trigger);
    });
    expect(
      screen.getAllByRole("menuitemradio").map((item) => item.textContent)
    ).toEqual(["Title", "Last save", "Last activity"]);
  });

  it("gathers a phone's controls into one sheet, the empty columns with them", async () => {
    await renderBoard();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Filter & sort" }));
    });
    expect(
      await screen.findByRole("button", {
        name: "Sort by Last activity, descending",
      })
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Sort by Title, not sorted" })
      );
    });
    await waitFor(() =>
      expect(fetchTracksPageMock.mock.calls.at(-1)?.[1].filters).toMatchObject({
        sort: "title.asc",
      })
    );

    const showEmpty = await screen.findByRole("switch", {
      name: /Show empty columns/,
    });
    expect(showEmpty.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      fireEvent.click(showEmpty);
    });
    expect(
      screen
        .getByRole("switch", { name: /Show empty columns/ })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(screen.getAllByText("To Do").length).toBeGreaterThan(0);
  });
});
