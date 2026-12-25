import { HISTORY_COMMANDS } from "@/components/commands/history";
import type { PeekPanelProps } from "@/components/tables/PeekPanel";
import type { BulkSelection } from "@/entities/api";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, mock, type Mock } from "bun:test";

import type { TableAction, TableActionResult } from "./generic-table-types";

type ToastOptions = { action?: { label: string; onClick: () => void } };
const toastSuccess = mock<(message: string, options?: ToastOptions) => void>();
const toastError = mock<(message: string) => void>();
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

mock.module("@/components/tables/PeekPanel", () => ({
  PeekPanel: (props: PeekPanelProps) => (
    <span data-testid="peek-title">{props.row?.title ?? "none"}</span>
  ),
}));
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: mock(async () => ({
      data: [],
      response: new Response("[]", { status: 200 }),
    })),
  },
}));

const { DATA, mixing, pressHotkey, renderGrid, stateProbe } =
  await import("./test-support");
const { useCopyText } = await import("@/components/copy-text/CopyTextProvider");

type Row = (typeof DATA)[number];

const THREE: Row = { ...DATA[0]!, id: 12, title: "Three", statusId: null };
const THREE_ROWS = [...DATA, THREE];

const rowActions = {
  label: (row: Row) => row.title,
  copyHref: (row: Row) => `/track/${row.id}`,
};
const peek = {
  toPeekRow: (row: Row) => ({ id: row.id, title: row.title }),
  href: (row: Row) => `/track/${row.id}`,
  titleField: "title",
};

type BulkPatch = (
  selection: BulkSelection,
  patch: Record<string, unknown>
) => Promise<{ ok: boolean; count?: number }>;

function renderActions(overrides: Parameters<typeof renderGrid>[2] = {}) {
  const onBulkPatch = mock<BulkPatch>(async () => ({ ok: true, count: 2 }));
  const result = renderGrid(undefined, undefined, {
    data: THREE_ROWS,
    enableSelection: true,
    bulkStatuses: [mixing],
    onBulkPatch,
    rowActions,
    ...overrides,
  });
  return { ...result, onBulkPatch };
}

const checkboxes = () =>
  screen.getAllByRole<HTMLInputElement>("checkbox", { name: "Select row" });
const checkedRows = () =>
  checkboxes()
    .map((box, index) => (box.checked ? index : -1))
    .filter((index) => index >= 0);

const selectRows = (...indexes: number[]) => {
  for (const index of indexes) fireEvent.click(checkboxes()[index]!);
};

const barButton = (name: string, index: number) =>
  screen.getAllByRole("button", { name })[index]!;

async function chooseStatus(index: number) {
  await act(async () => {
    fireEvent.keyDown(barButton("Set status of row", index), {
      key: "ArrowDown",
    });
  });
  const items = await screen.findAllByRole("menuitem", { name: /mixing/i });
  await act(async () => {
    fireEvent.click(items.at(-1)!);
  });
}

async function chooseMenuItem(index: number, name: string) {
  await act(async () => {
    fireEvent.keyDown(barButton("More actions for row", index), {
      key: "ArrowDown",
    });
  });
  const items = await screen.findAllByRole("menuitem", { name });
  await act(async () => {
    fireEvent.click(items.at(-1)!);
  });
}

describe("useRowActions Move up and Move down", () => {
  const reorderWith = (
    onMove: Mock<(a: number, b: number) => Promise<boolean>>
  ) =>
    ({
      columnId: "trackNumber",
      onMove,
      onSetPlace: mock(async () => true),
    }) as const;
  const menuNames = async (index: number) => {
    await act(async () => {
      fireEvent.keyDown(barButton("More actions for row", index), {
        key: "ArrowDown",
      });
    });
    return screen.getAllByRole("menuitem").map((item) => item.textContent);
  };
  const titles = () =>
    screen
      .getAllByRole("row")
      .map((row) => /One|Two|Three/.exec(row.textContent)?.[0])
      .filter(Boolean);

  it("moves an unnumbered row past the one listed beside it, and shows it at once", async () => {
    const onMove = mock(async () => true);
    renderActions({ reorder: reorderWith(onMove), persistStateInUrl: false });

    await chooseMenuItem(1, "Move down");

    expect(onMove).toHaveBeenCalledWith(11, 12);
    expect(titles()).toEqual(["One", "Three", "Two"]);
  });

  it("puts the rows back when the move is not saved", async () => {
    renderActions({
      reorder: reorderWith(mock(async () => false)),
      persistStateInUrl: false,
    });

    await chooseMenuItem(1, "Move up");

    expect(titles()).toEqual(["One", "Two", "Three"]);
  });

  it("offers neither while the table is sorted by something else", async () => {
    renderActions({
      reorder: reorderWith(mock(async () => true)),
      persistStateInUrl: false,
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Title" }));
    });
    const names = await menuNames(1);
    expect(names).not.toContain("Move up");
    expect(names).not.toContain("Move down");
  });
});

describe("useRowActions targets & single-row actions", () => {
  it("routes status changes to onCellSave for unselected or lone-selected rows without clearing selection", async () => {
    const { onBulkPatch, onCellSave } = renderActions();
    selectRows(0, 1);

    await chooseStatus(2);
    expect(onCellSave).toHaveBeenCalledWith(12, "statusId", 2);
    expect(onBulkPatch).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([0, 1]);

    selectRows(1); // leaves only row 0 selected
    await chooseStatus(0);
    expect(onCellSave).toHaveBeenCalledWith(10, "statusId", 2);
    expect(onBulkPatch).not.toHaveBeenCalled();
  });

  it("routes status changes inside a multi-row selection to onBulkPatch, offers Undo and keeps the selection", async () => {
    const undo = async (): Promise<TableActionResult> => ({
      ok: true,
      message: "Put 2 rows back",
    });
    const onBulkPatch = mock<BulkPatch>(async () => ({
      ok: true,
      count: 2,
      undo,
    }));
    const { onCellSave, unmount } = renderActions({ onBulkPatch });
    selectRows(0, 1);

    await chooseStatus(1);
    expect(onBulkPatch).toHaveBeenCalledWith(
      { ids: [10, 11] },
      { statusId: 2 }
    );
    expect(onCellSave).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([0, 1]);
    expect(toastSuccess.mock.calls.at(-1)?.[1]?.action?.label).toBe("Undo");
    unmount();

    const failing = mock<BulkPatch>(async () => ({ ok: false }));
    renderActions({ onBulkPatch: failing });
    selectRows(0, 1);
    await chooseStatus(0);
    expect(failing).toHaveBeenCalledTimes(1);
    expect(checkedRows()).toEqual([0, 1]);
  });

  it("opens peek on Open row and copies the row's absolute link on Copy link", async () => {
    (
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL("http://localhost/project/1/tracks");
    renderActions({ peek });

    await act(async () => {
      fireEvent.click(barButton("Open row in side panel", 1));
    });
    expect((await screen.findByTestId("peek-title")).textContent).toBe("Two");

    await act(async () => {
      fireEvent.click(barButton("Copy link to row", 1));
    });
    const standIns = (useCopyText as unknown as Mock<() => Mock<() => void>>)
      .mock.results;
    const called = standIns
      .map((result) => result.value as Mock<() => void>)
      .filter((copy) => copy.mock.calls.length > 0);
    expect(called[0]).toHaveBeenCalledWith("http://localhost/track/11", {
      success: "Link copied",
    });
  });

  it("withholds action bar when rowActions is absent and gates Set status to editors", async () => {
    const bare = renderActions({ rowActions: undefined, peek });
    expect(
      screen.queryByRole("button", { name: "More actions for row" })
    ).toBeNull();
    bare.unmount();

    const viewer = renderGrid("viewer", undefined, {
      data: THREE_ROWS,
      bulkStatuses: [mixing],
      rowActions,
    });
    await act(async () => {
      fireEvent.keyDown(barButton("More actions for row", 0), {
        key: "ArrowDown",
      });
    });
    expect(screen.queryByRole("menuitem", { name: "Set status" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Set status of row" })
    ).toBeNull();
    viewer.unmount();

    renderGrid("editor", undefined, {
      data: THREE_ROWS,
      bulkStatuses: [mixing],
      rowActions,
    });
    expect(
      screen.getAllByRole("button", { name: "Set status of row" })
    ).not.toHaveLength(0);
  });
});

describe("useRowActions declared actions", () => {
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
  });

  type Run = (selection: BulkSelection) => Promise<TableActionResult>;

  function archive(run: Run): TableAction<Row> {
    return {
      id: "archive",
      label: "Archive",
      offered: (row) => row.genre === "Rock",
      run: mock(run),
    };
  }

  const archivedOk: Run = async () => ({ ok: true, message: "Archived" });

  it("gates declared actions by offered predicate per row and in the bulk bar", async () => {
    renderActions({ actions: [archive(archivedOk)] });

    await act(async () => {
      fireEvent.keyDown(barButton("More actions for row", 0), {
        key: "ArrowDown",
      });
    });
    expect(
      await screen.findAllByRole("menuitem", { name: "Archive" })
    ).not.toHaveLength(0);

    await act(async () => {
      fireEvent.keyDown(barButton("More actions for row", 1), {
        key: "ArrowDown",
      });
    });
    selectRows(1);
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  });

  it("runs a declared action across a mixed selection from row menu or bulk bar", async () => {
    const action = archive(archivedOk);
    const first = renderActions({ actions: [action] });
    selectRows(0, 1);

    await chooseMenuItem(1, "Archive");
    expect(action.run).toHaveBeenCalledWith({ ids: [10, 11] });
    expect(checkedRows()).toEqual([0, 1]);
    first.unmount();

    const bulk = archive(archivedOk);
    renderActions({ actions: [bulk] });
    selectRows(0, 1);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    });
    expect(bulk.run).toHaveBeenCalledWith({ ids: [10, 11] });
    expect(checkedRows()).toEqual([0, 1]);
  });

  it("toasts Undo on success and preserves selection with error toast on failure or throw", async () => {
    const undo = mock(async (): Promise<TableActionResult> => ({
      ok: true,
      message: "Unarchived",
    }));
    const ok = renderActions({
      actions: [archive(async () => ({ ok: true, message: "Archived", undo }))],
    });
    await chooseMenuItem(0, "Archive");
    const [message, options] = toastSuccess.mock.calls[0]!;
    expect(message).toBe("Archived");
    expect(options?.action?.label).toBe("Undo");
    await act(async () => {
      options!.action!.onClick();
    });
    expect(undo).toHaveBeenCalledTimes(1);
    ok.unmount();

    const fail = renderActions({
      actions: [archive(async () => ({ ok: false, message: "Nope" }))],
    });
    selectRows(0, 1);
    await chooseMenuItem(0, "Archive");
    expect(toastError).toHaveBeenCalledWith("Nope");
    expect(checkedRows()).toEqual([0, 1]);
    fail.unmount();

    renderActions({
      actions: [
        archive(async () => {
          throw new Error("offline");
        }),
      ],
    });
    selectRows(0, 1);
    await chooseMenuItem(0, "Archive");
    expect(toastError).toHaveBeenCalledWith("Could not archive rows");
    expect(checkedRows()).toEqual([0, 1]);
  });
});

describe("useRowActions row keys", () => {
  const singles = { id: 5, title: "Singles" };
  const onBulkAddToCollection = mock(async () => ({ ok: true, count: 1 }));

  function archive(run: () => Promise<TableActionResult>): TableAction<Row> {
    return {
      id: "archive",
      label: "Archive",
      offered: (row) => row.genre === "Rock",
      run: mock(run),
    };
  }

  function cursorOn(index: number) {
    for (let step = 0; step <= index; step += 1) pressHotkey("j");
  }

  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
    onBulkAddToCollection.mockClear();
  });

  it("starts rename on r when peek exists, and focuses search on f", () => {
    const probe = stateProbe();
    renderActions({ peek, children: <probe.Probe /> });

    cursorOn(1);
    pressHotkey("r");
    expect(probe.state().peekId).toBe(11);
    expect(probe.state().renaming).toBe(true);

    pressHotkey("f");
    expect(document.activeElement).toBe(
      screen.getAllByRole("searchbox", { name: "Search the table" })[0]!
    );
  });

  it("archives on e with Undo and repeats on the next row with .", async () => {
    const undo = mock(async (): Promise<TableActionResult> => ({
      ok: true,
      message: "Unarchived",
    }));
    const action = archive(async () => ({
      ok: true,
      message: "Archived",
      undo,
    }));
    renderActions({ actions: [action], extraCommands: HISTORY_COMMANDS });

    cursorOn(0);
    await act(async () => {
      pressHotkey("e");
    });
    expect(toastSuccess.mock.calls[0]?.[1]?.action?.label).toBe("Undo");

    pressHotkey("j");
    pressHotkey("j");
    await act(async () => {
      pressHotkey(".");
    });

    expect(action.run).toHaveBeenNthCalledWith(1, { ids: [10] });
    expect(action.run).toHaveBeenNthCalledWith(2, { ids: [12] });
  });

  it("opens and re-opens the cursor row's collection submenu on a", async () => {
    renderActions({ bulkCollections: [singles], onBulkAddToCollection });

    cursorOn(1);
    await act(async () => {
      pressHotkey("a");
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Singles" }));
    });
    expect(onBulkAddToCollection).toHaveBeenCalledWith(5, [11]);

    await act(async () => {
      pressHotkey("a");
    });
    await act(async () => {
      fireEvent.click(
        (await screen.findAllByRole("menuitem", { name: "Singles" })).at(-1)!
      );
    });
    expect(onBulkAddToCollection).toHaveBeenCalledTimes(2);
  });

  it("ignores r without peek, e when not offered, and a without collections", async () => {
    const action = archive(async () => ({ ok: true, message: "Archived" }));
    const probe = stateProbe();
    renderActions({
      actions: [action],
      bulkCollections: [],
      onBulkAddToCollection,
      children: <probe.Probe />,
    });

    cursorOn(1); // genre: Pop -> archive not offered
    await act(async () => {
      pressHotkey("r");
      pressHotkey("e");
      pressHotkey("a");
    });

    expect(probe.state().renaming).toBe(false);
    expect(action.run).not.toHaveBeenCalled();
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});
