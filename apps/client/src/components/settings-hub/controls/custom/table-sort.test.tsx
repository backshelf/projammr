import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const useHub = mock(() => ({ projectId: 1 }));
mock.module("../../hub-rows", () => ({ useHub }));

const useParts = mock(() => ({
  columns: [
    { id: "title", header: "Title" },
    { id: "bpm", header: "BPM" },
    { id: "labels", header: "Labels", enableSorting: false },
  ],
}));
mock.module("@/entities/tables", () => ({
  entityTable: () => ({ useParts }),
}));

const { SETTINGS } = await import("@workspace/settings");
const { TableSortControl } = await import("./table-sort");

const DEFINITION = SETTINGS["tables.trackSort"] as never;

function mount(value: unknown, disabled = false) {
  const onChange = mock<(value: unknown) => void>();
  render(
    <TableSortControl
      definition={DEFINITION}
      value={value}
      onChange={onChange}
      disabled={disabled}
      id="track-sort"
    />
  );
  return onChange;
}

// Base UI's menu trigger opens on pointerdown, which happy-dom's synthetic
// pointer event does not carry, so open it with a key instead (as
// BulkActionsBar.test.tsx does).
async function openMenu(name: string | RegExp) {
  const trigger = screen.getByRole("button", { name });
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
}

afterEach(cleanup);

describe("TableSortControl", () => {
  it("omits unsortable columns and writes a picked column ascending by default", async () => {
    const onChange = mount("");
    expect(screen.queryByRole("button", { name: "Ascending" })).toBeNull();

    await openMenu("None");

    expect(screen.queryByRole("menuitem", { name: "Labels" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "BPM" }));

    expect(onChange).toHaveBeenCalledWith("bpm.asc");
  });

  it("shows the active sort and flips asc to desc while keeping the column", () => {
    const onChange = mount("bpm.asc");
    expect(screen.getByText("Sorted by BPM")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ascending" }));

    expect(onChange).toHaveBeenCalledWith("bpm.desc");
  });
});
