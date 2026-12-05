import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { LEVEL_COLOURS, scaleLevel } from "@/fields/priority-fixture";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { PriorityLevel } from "@workspace/api/api";
import type { ReactNode } from "react";

import {
  DataTableProvider,
  type DataTableConfigValue,
  type DataTableStateValue,
} from "../data-table-context";
import type { FilterColumnConfig } from "../generic-table-types";
import { describeBulkScope, Selection } from "./Selection";

mock.module("sonner", () => ({
  toast: { success: mock(), error: mock() },
}));

const LEVELS: PriorityLevel[] = [
  scaleLevel(21, "Someday", 0, { colour: LEVEL_COLOURS.faint }),
  scaleLevel(22, "Now", 1, { colour: LEVEL_COLOURS.picked }),
];

const FILTER_COLUMNS: FilterColumnConfig[] = [
  {
    id: "status",
    label: "Status",
    param: "status",
    options: [
      { value: "1", label: "In Progress" },
      { value: "2", label: "Done" },
    ],
  },
];

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PoliciesProvider policies={DEFAULT_POLICIES}>
      <MotionProvider>{children}</MotionProvider>
    </PoliciesProvider>
  );
}

afterEach(cleanup);

function renderSelection({
  selectAllMatching,
  onBulkPatch,
}: {
  selectAllMatching: boolean;
  onBulkPatch: ReturnType<typeof mock>;
}) {
  const clearSelection = mock();
  const config = {
    enableSelection: true,
    entityLabel: "track",
    totalRows: 42,
    setSelectAllMatching: mock(),
    clearSelection,
    bulkPriorityLevels: LEVELS,
    filterColumns: FILTER_COLUMNS,
    urlState: {
      state: {
        globalFilter: "",
        columnFilters: { status: "1" },
      },
    },
    onBulkPatch,
    data: [
      { id: 1, title: "Alpha" },
      { id: 2, title: "Beta" },
    ],
  } as unknown as DataTableConfigValue<{ id: number; title: string }>;

  const state = {
    selectedIds: [1, 2],
    selectAllMatching,
    canSelectAllMatching: !selectAllMatching,
    bulkSelection: selectAllMatching
      ? { all: true, status: "1" }
      : { ids: [1, 2] },
    selectMode: false,
  } as unknown as DataTableStateValue<{ id: number; title: string }>;

  return {
    clearSelection,
    ...render(
      <DataTableProvider config={config} state={state}>
        <Selection />
      </DataTableProvider>,
      { wrapper: Wrapper }
    ),
  };
}

async function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  return screen.findByRole("menu", { name });
}

describe("describeBulkScope", () => {
  it("formats active search and choice filters using column option labels", () => {
    expect(
      describeBulkScope({
        globalFilter: "ambient",
        columnFilters: { status: "1,2" },
        filterColumns: FILTER_COLUMNS,
      })
    ).toBe('Search: "ambient" · Status: In Progress, Done');
  });

  it("describes unfiltered views and route scopes clearly", () => {
    expect(
      describeBulkScope({
        globalFilter: "",
        columnFilters: {},
      })
    ).toBe("entire view");

    expect(
      describeBulkScope({
        globalFilter: "",
        columnFilters: {},
        scopeParams: { archived: "only" },
      })
    ).toBe("archived view");

    expect(
      describeBulkScope({
        globalFilter: "",
        columnFilters: {},
        scopeParams: { collectionId: "7" },
      })
    ).toBe("this collection");
  });
});

describe("Selection cross-page confirmation", () => {
  it("shows exact active scope and requires confirmation before running { all: true } bulk mutations", async () => {
    const onBulkPatch = mock(async () => ({ ok: true, count: 42 }));
    const { clearSelection } = renderSelection({
      selectAllMatching: true,
      onBulkPatch,
    });

    expect(
      screen.getByText("All 42 tracks (Status: In Progress)")
    ).not.toBeNull();

    await openMenu("Priority");
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Now" }));
    });

    // Must not execute immediately when selecting all matching across pages.
    expect(onBulkPatch).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain(
      "Set priority to Now for all 42 tracks?"
    );
    expect(dialog.textContent).toContain("Status: In Progress");

    // Cancelling leaves the backend untouched.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(onBulkPatch).not.toHaveBeenCalled();

    // Confirming runs the bulk patch with the { all: true } selection.
    await openMenu("Priority");
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Now" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Apply to all 42" }));
    });

    expect(onBulkPatch).toHaveBeenCalledWith(
      { all: true, status: "1" },
      { priorityId: 22 }
    );
    expect(clearSelection).toHaveBeenCalledTimes(1);
  });

  it("executes explicit per-page ID bulk mutations immediately without confirmation", async () => {
    const onBulkPatch = mock(async () => ({ ok: true, count: 2 }));
    renderSelection({ selectAllMatching: false, onBulkPatch });

    expect(
      screen.getByRole("button", { name: "Select all 42 matching" })
    ).not.toBeNull();

    await openMenu("Priority");
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Now" }));
    });

    expect(onBulkPatch).toHaveBeenCalledWith(
      { ids: [1, 2] },
      { priorityId: 22 }
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
