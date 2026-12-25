import type { BulkSelection } from "@/entities/api";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { Label } from "@workspace/api/api";
import { DATA, mixing, renderGrid } from "./test-support";

const played = mock<(ids?: readonly number[]) => Promise<void>>(async () => {});
const enqueued = mock<(ids?: readonly number[]) => Promise<void>>(
  async () => {}
);
let playList: { play: typeof played; enqueue: typeof enqueued } | null = null;
mock.module("@/components/music-player/PlayList", () => ({
  usePlayList: () => playList,
}));

const ROW_CHECKBOX = "Select row";
const LOADED_CHECKBOX = "Select all loaded rows";

const clientFav: Label = {
  id: 3,
  name: "Client Fav",
  // eslint-disable-next-line no-restricted-syntax -- a label's own colourHex, not a class name
  colourHex: "#94A3B8",
  projectId: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

type BulkPatch = (
  selection: BulkSelection,
  patch: Record<string, unknown>
) => Promise<{ ok: boolean; count?: number }>;

type BulkSetLabels = (
  selection: BulkSelection,
  labels: { add: number[]; remove: number[] }
) => Promise<{ ok: boolean; count?: number }>;

const okPatch = () => mock<BulkPatch>(async () => ({ ok: true, count: 2 }));
const okSetLabels = () =>
  mock<BulkSetLabels>(async () => ({ ok: true, count: 2 }));

const serverPaged = (
  overrides: Parameters<typeof renderGrid>[2] = {}
): Parameters<typeof renderGrid>[2] => ({
  enableSelection: true,
  bulkStatuses: [mixing],
  persistStateInUrl: true,
  serverPage: {
    rowCount: 5,
    load: () => Promise.reject(new Error("not wired")),
  },
  ...overrides,
});

const rowCheckboxes = () => screen.getAllByLabelText(ROW_CHECKBOX);
const bar = () => screen.queryByLabelText("Clear selection");
const barCount = (text: string) =>
  screen.getByText(text, { ignore: "script, style, [role=status]" });
const announced = () => screen.getByRole("status").textContent;

async function chooseStatus() {
  const name = new RegExp(mixing.name, "i");
  const trigger = screen.getByRole("button", { name: "Set status" });
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  });
}

async function chooseAddLabel(label: Label) {
  const trigger = screen.getByRole("button", { name: "Labels" });
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  await act(async () => {
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Add label…" })
    );
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name: label.name }));
  });
}

const setUrl = (url: string) =>
  (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL(url);

function expectSelectionEmpty() {
  for (const box of rowCheckboxes()) {
    expect((box as HTMLInputElement).checked).toBe(false);
  }
  fireEvent.click(rowCheckboxes()[0]!);
  expect(barCount("1 row selected")).toBeDefined();
}

afterEach(() => {
  setUrl("about:blank");
  playList = null;
  played.mockClear();
  enqueued.mockClear();
});

describe("DataTable selection", () => {
  it("plays and queues the ticked rows in the order they show, not the order they were ticked", async () => {
    playList = { play: played, enqueue: enqueued };
    renderGrid(undefined, undefined, { enableSelection: true });
    fireEvent.click(rowCheckboxes()[1]!);
    fireEvent.click(rowCheckboxes()[0]!);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Play" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add to queue" }));
    });

    const shownIds = DATA.map((row) => row.id);
    expect(played.mock.calls).toEqual([[shownIds]]);
    expect(enqueued.mock.calls).toEqual([[shownIds]]);
    expect(barCount("2 rows selected")).toBeDefined();
  });

  it("offers no playback on rows that are not music", () => {
    renderGrid(undefined, undefined, { enableSelection: true });
    fireEvent.click(rowCheckboxes()[0]!);
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
  });

  it("tracks row and select-all checkboxes, announces counts, and empties on clear", () => {
    renderGrid(undefined, undefined, { enableSelection: true });
    expect(bar()).toBeNull();
    expect(announced()).toBe("");

    fireEvent.click(rowCheckboxes()[0]!);
    expect(barCount("1 row selected")).toBeDefined();
    expect(announced()).toBe("1 row selected");

    fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
    expect(barCount("2 rows selected")).toBeDefined();
    expect(announced()).toBe("2 rows selected");
    for (const box of rowCheckboxes()) {
      expect((box as HTMLInputElement).checked).toBe(true);
    }

    fireEvent.click(screen.getByLabelText("Clear selection"));
    expectSelectionEmpty();
  });

  it("calls onBulkPatch with ticked ids and keeps them ticked for the next change", async () => {
    const onBulkPatch = okPatch();
    renderGrid(undefined, undefined, {
      enableSelection: true,
      bulkStatuses: [mixing],
      onBulkPatch,
    });
    fireEvent.click(rowCheckboxes()[1]!);

    await chooseStatus();
    await act(async () => {});

    expect(onBulkPatch).toHaveBeenCalledWith(
      { ids: [DATA[1]!.id] },
      { statusId: 2 }
    );
    expect(barCount("1 row selected")).toBeDefined();
  });

  it("keeps the selection when a bulk status change fails", async () => {
    const onBulkPatch = mock<BulkPatch>(async () => ({ ok: false }));
    renderGrid(undefined, undefined, {
      enableSelection: true,
      bulkStatuses: [mixing],
      onBulkPatch,
    });
    fireEvent.click(rowCheckboxes()[0]!);

    await chooseStatus();
    await act(async () => {});

    expect(onBulkPatch).toHaveBeenCalledTimes(1);
    expect(barCount("1 row selected")).toBeDefined();
    expect((rowCheckboxes()[0] as HTMLInputElement).checked).toBe(true);
  });

  it("withholds selection checkboxes and bulk bar from viewers", () => {
    renderGrid("viewer", undefined, {
      enableSelection: true,
      bulkStatuses: [mixing],
      onBulkPatch: okPatch(),
    });

    expect(screen.queryByLabelText(ROW_CHECKBOX)).toBeNull();
    expect(screen.queryByLabelText(LOADED_CHECKBOX)).toBeNull();
    expect(bar()).toBeNull();
  });
});

async function confirmAllMatching(count: number) {
  const confirm = await screen.findByRole("button", {
    name: `Apply to all ${count}`,
  });
  await act(async () => {
    fireEvent.click(confirm);
  });
}

describe("DataTable select all matching", () => {
  it("escalates to all-matching with filters and scopeParams, confirms, and keeps the selection", async () => {
    setUrl("http://localhost/?q=demo");
    const onBulkPatch = okPatch();
    renderGrid(
      undefined,
      undefined,
      serverPaged({
        onBulkPatch,
        serverPage: {
          rowCount: 5,
          scopeParams: { collection: "3" },
          load: () => Promise.reject(new Error("not wired")),
        },
      })
    );

    fireEvent.click(rowCheckboxes()[0]!);
    expect(screen.queryByText(/Select all .*matching/i)).toBeNull();

    fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
    fireEvent.click(screen.getByText("Select all 5 matching"));
    expect(barCount('All 5 rows (Search: "demo")')).toBeDefined();
    expect(screen.queryByText(/Select all .*matching/i)).toBeNull();

    await chooseStatus();
    expect(onBulkPatch).not.toHaveBeenCalled();
    await confirmAllMatching(5);
    await act(async () => {});

    expect(onBulkPatch).toHaveBeenCalledWith(
      { all: true, q: "demo", collection: "3" },
      { statusId: 2 }
    );
    expect(barCount('All 5 rows (Search: "demo")')).toBeDefined();
  });

  it("keeps all matching chosen when a bulk status change fails", async () => {
    renderGrid(
      undefined,
      undefined,
      serverPaged({ onBulkPatch: mock<BulkPatch>(async () => ({ ok: false })) })
    );
    fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
    fireEvent.click(screen.getByText("Select all 5 matching"));

    await chooseStatus();
    await confirmAllMatching(5);
    await act(async () => {});

    expect(barCount("All 5 rows (entire view)")).toBeDefined();
  });

  it("withholds select all matching when opted out, all rows are loaded, or filtering locally", () => {
    const cases: Parameters<typeof renderGrid>[2][] = [
      serverPaged({
        serverPage: {
          rowCount: 5,
          selectAllMatching: false,
          load: () => Promise.reject(new Error("not wired")),
        },
      }),
      serverPaged({
        serverPage: {
          rowCount: 2,
          load: () => Promise.reject(new Error("not wired")),
        },
      }),
      serverPaged({ persistStateInUrl: false }),
    ];

    for (const overrides of cases) {
      const { unmount } = renderGrid(undefined, undefined, overrides);
      fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
      expect(screen.queryByText(/Select all .*matching/i)).toBeNull();
      unmount();
    }
  });

  it("drops back to explicit ids when a row is unticked after choosing all matching", async () => {
    const onBulkPatch = okPatch();
    renderGrid(undefined, undefined, serverPaged({ onBulkPatch }));
    fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
    fireEvent.click(screen.getByText("Select all 5 matching"));
    expect(barCount("All 5 rows (entire view)")).toBeDefined();

    fireEvent.click(rowCheckboxes()[0]!);
    expect(barCount("1 row selected")).toBeDefined();

    await chooseStatus();
    expect(onBulkPatch).toHaveBeenCalledWith(
      { ids: [DATA[1]!.id] },
      { statusId: 2 }
    );
  });

  it("calls onBulkSetLabels with the all-matching form after confirmation when adding a label", async () => {
    setUrl("http://localhost/?q=demo");
    const onBulkSetLabels = okSetLabels();
    renderGrid(
      undefined,
      undefined,
      serverPaged({ bulkLabels: [clientFav], onBulkSetLabels })
    );
    fireEvent.click(screen.getByLabelText(LOADED_CHECKBOX));
    fireEvent.click(screen.getByText("Select all 5 matching"));

    await chooseAddLabel(clientFav);
    expect(onBulkSetLabels).not.toHaveBeenCalled();
    await confirmAllMatching(5);
    await act(async () => {});

    expect(onBulkSetLabels).toHaveBeenCalledWith(
      { all: true, q: "demo" },
      { add: [clientFav.id], remove: [] }
    );
  });
});
