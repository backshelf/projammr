import type { BulkSelection } from "@/entities/api";
import type { DeleteResult } from "@/components/tables/generic-table-types";
import type { MemberRole } from "@workspace/api/api";
import { useRequestRowDelete } from "@/components/tables/row-delete";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";
import type { DeleteKind } from "@/lib/policies/shell";
import { createDataTableHelper } from "@workspace/ui/lib/table-config";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, mock, spyOn } from "bun:test";
import { toast } from "sonner";
import {
  columns,
  DATA,
  renderGrid,
  type Row,
  TestDataTable,
} from "./test-support";

const toastSuccess = spyOn(toast, "success") as unknown as ReturnType<
  typeof mock<
    (
      message: string,
      options?: { action: { label: string; onClick: () => void } }
    ) => void
  >
>;

const THREE: Row = {
  id: 12,
  title: "Three",
  statusId: null,
  genre: "Rock",
  mastered: false,
  notes: "third",
};
const THREE_ROWS = [...DATA, THREE];

function RemoveCell({ id, title }: { id: number; title: string }) {
  const request = useRequestRowDelete();
  return request ? (
    <button type="button" onClick={() => request([id], `"${title}"`)}>
      Remove {title}
    </button>
  ) : (
    <span>Cannot delete {title}</span>
  );
}

const REMOVE_CELL = /^Remove (One|Two|Three)$/;

const helper = createDataTableHelper<Row>();
const removeColumns = helper.columns([
  helper.accessor((row) => row.title, { id: "title", header: "Title" }),
  helper.accessor((row) => row.id, {
    id: "remove",
    header: "Remove",
    cell: (info) => (
      <RemoveCell id={info.row.original.id} title={info.row.original.title} />
    ),
  }),
]);

function handlers() {
  return {
    onDelete: mock<(id: number, label: string) => Promise<DeleteResult>>(
      async () => ({ ok: true })
    ),
    onBulkDelete: mock<(selection: BulkSelection) => Promise<DeleteResult>>(
      async () => ({ ok: true })
    ),
  };
}

function renderDeleteGrid(
  overrides: Parameters<typeof renderGrid>[2] = {},
  {
    withRowDelete = true,
    role,
  }: { withRowDelete?: boolean; role?: MemberRole } = {}
) {
  toastSuccess.mockClear();
  const { onDelete, onBulkDelete } = handlers();
  const result = renderGrid(role, undefined, {
    data: THREE_ROWS,
    enableSelection: true,
    entityLabel: "track",
    onBulkDelete,
    ...(withRowDelete
      ? { rowActions: { onDelete, label: (row: Row) => row.title } }
      : {}),
    ...overrides,
  });
  const rows = () =>
    Array.from(result.container.querySelectorAll<HTMLElement>("tbody tr"));
  return { ...result, rows, onDelete, onBulkDelete };
}

const rowBoxes = () =>
  screen.getAllByRole<HTMLInputElement>("checkbox", { name: "Select row" });

async function tick(fn: () => void) {
  await act(async () => {
    fn();
  });
}

const selectRows = (...indexes: number[]) =>
  tick(() => {
    for (const index of indexes) fireEvent.click(rowBoxes()[index]!);
  });

async function chooseRowDelete(row: HTMLElement | undefined, name: string) {
  if (!row) throw new Error("no row");
  await tick(() => fireEvent.contextMenu(row));
  await tick(() => fireEvent.click(screen.getByRole("menuitem", { name })));
}

const dialog = (title: string) =>
  screen.findByRole("alertdialog", { name: title });

const confirm = async (open: HTMLElement) =>
  tick(() =>
    fireEvent.click(within(open).getByRole("button", { name: "Delete" }))
  );

const checkedRows = () =>
  rowBoxes()
    .map((box, index) => (box.checked ? index : -1))
    .filter((index) => index >= 0);

describe("DataTable row delete routing", () => {
  it("confirms and deletes a single unselected row via rowActions.onDelete without clearing selection", async () => {
    const { rows, onDelete, onBulkDelete } = renderDeleteGrid();
    await selectRows(1);

    await chooseRowDelete(rows()[0], "Delete");
    await confirm(await dialog('Delete "One"?'));

    expect(onDelete).toHaveBeenCalledWith(10, '"One"');
    expect(onBulkDelete).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([1]);
  });

  it("treats a lone selected row as a single-row delete without clearing selection", async () => {
    const { rows, onDelete, onBulkDelete } = renderDeleteGrid();
    await selectRows(0);

    await chooseRowDelete(rows()[0], "Delete");
    await confirm(await dialog('Delete "One"?'));

    expect(onDelete).toHaveBeenCalledWith(10, '"One"');
    expect(onBulkDelete).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([0]);
  });

  it("routes row Delete inside a multi-row selection to onBulkDelete and clears selection, while an outside row deletes alone", async () => {
    const { rows, onDelete, onBulkDelete } = renderDeleteGrid();
    await selectRows(0, 1);

    await chooseRowDelete(rows()[2], "Delete");
    await confirm(await dialog('Delete "Three"?'));
    expect(onDelete).toHaveBeenCalledWith(12, '"Three"');
    expect(onBulkDelete).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([0, 1]);

    await chooseRowDelete(rows()[0], "Delete 2 tracks");
    await confirm(await dialog("Delete 2 tracks?"));
    expect(onBulkDelete).toHaveBeenCalledWith({ ids: [10, 11] });
    expect(checkedRows()).toEqual([]);
  });

  it("withholds Delete when the needed handler is missing", async () => {
    const { rows, unmount } = renderDeleteGrid(
      { onBulkDelete: undefined },
      { withRowDelete: false }
    );
    await tick(() => fireEvent.contextMenu(rows()[0]!));
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    unmount();

    const multi = renderDeleteGrid({ onBulkDelete: undefined });
    await selectRows(0, 1);
    await tick(() => fireEvent.contextMenu(multi.rows()[0]!));
    expect(screen.queryByRole("menuitem", { name: /^Delete/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("DataTable bulk bar delete & cancel", () => {
  it("confirms through onBulkDelete and clears selection on success", async () => {
    const { onDelete, onBulkDelete } = renderDeleteGrid();
    await selectRows(0, 2);

    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    );
    await confirm(await dialog("Delete 2 tracks?"));

    expect(onBulkDelete).toHaveBeenCalledWith({ ids: [10, 12] });
    expect(onDelete).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([]);
  });

  it("keeps the selection when bulk delete fails or confirmation is cancelled", async () => {
    const onBulkDelete = mock<
      (selection: BulkSelection) => Promise<{ ok: boolean }>
    >(async () => ({ ok: false }));
    const cancelled = renderDeleteGrid({ onBulkDelete });
    await selectRows(0, 1);

    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    );
    const open = await dialog("Delete 2 tracks?");
    await tick(() =>
      fireEvent.click(within(open).getByRole("button", { name: "Cancel" }))
    );
    expect(onBulkDelete).not.toHaveBeenCalled();
    expect(cancelled.onDelete).not.toHaveBeenCalled();
    expect(checkedRows()).toEqual([0, 1]);
    cancelled.unmount();

    renderDeleteGrid({ onBulkDelete });
    await selectRows(0, 1);
    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    );
    await confirm(await dialog("Delete 2 tracks?"));
    expect(onBulkDelete).toHaveBeenCalledTimes(1);
    expect(checkedRows()).toEqual([0, 1]);
  });
});

describe("DataTable useRequestRowDelete", () => {
  it("routes single-id deletes to rowActions.onDelete when available, else falls back to onBulkDelete", async () => {
    const withRow = renderDeleteGrid({ columns: removeColumns });
    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Remove Two" }))
    );
    await confirm(await dialog('Delete "Two"?'));
    expect(withRow.onDelete).toHaveBeenCalledWith(11, '"Two"');
    expect(withRow.onBulkDelete).not.toHaveBeenCalled();
    withRow.unmount();

    const bulkOnly = renderDeleteGrid(
      { columns: removeColumns },
      { withRowDelete: false }
    );
    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Remove Two" }))
    );
    await confirm(await dialog('Delete "Two"?'));
    expect(bulkOnly.onBulkDelete).toHaveBeenCalledWith({ ids: [11] });
  });

  it("yields null when no delete handler exists or the caller is a viewer", () => {
    const none = renderDeleteGrid(
      { columns: removeColumns, onBulkDelete: undefined },
      { withRowDelete: false }
    );
    expect(screen.queryByRole("button", { name: REMOVE_CELL })).toBeNull();
    none.unmount();

    renderDeleteGrid({ columns: removeColumns }, { role: "viewer" });
    expect(screen.queryByRole("button", { name: REMOVE_CELL })).toBeNull();
  });
});

describe("DataTable delete into the trash", () => {
  it("offers one Undo for a whole batch, and none for a delete for good", async () => {
    const undo = mock(async () => ({ ok: true as const, message: "Back" }));
    const { rows, onBulkDelete } = renderDeleteGrid({
      deleteCopy: () => ({
        description: "Kept for 30 days.",
        confirmLabel: "Move to trash",
        destructive: false,
      }),
    });
    onBulkDelete.mockImplementationOnce(async () => ({
      ok: true,
      deleted: 2,
      undo,
    }));
    await selectRows(0, 1);
    await chooseRowDelete(rows()[0], "Delete 2 tracks");
    const open = await dialog("Delete 2 tracks?");
    expect(within(open).getByText("Kept for 30 days.")).toBeTruthy();
    await tick(() =>
      fireEvent.click(
        within(open).getByRole("button", { name: "Move to trash" })
      )
    );

    expect(toastSuccess).toHaveBeenCalledTimes(1);
    const [message, options] = toastSuccess.mock.lastCall!;
    expect(message).toBe("Moved 2 tracks to the trash");
    expect(options!.action.label).toBe("Undo");
    await tick(() => options!.action.onClick());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.lastCall![0]).toBe("Back");

    await chooseRowDelete(rows()[2], "Delete");
    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: "Move to trash" }))
    );
    expect(toastSuccess.mock.lastCall).toEqual(['Deleted "Three"', undefined]);
  });
});

describe("DataTable delete behind the feedback policy's gate", () => {
  const confirmsOff = (kind: DeleteKind) => ({
    ...DEFAULT_POLICIES,
    feedback: {
      ...DEFAULT_POLICIES.feedback,
      confirmDeletes: {
        ...DEFAULT_POLICIES.feedback.confirmDeletes,
        [kind]: false,
      },
    },
  });

  function renderUnder(off: DeleteKind) {
    const { onDelete, onBulkDelete } = handlers();
    const result = render(
      <PoliciesProvider policies={confirmsOff(off)}>
        <TestDataTable
          data={THREE_ROWS}
          columns={columns}
          persistStateInUrl={false}
          enableSelection
          entityLabel="track"
          deleteKind="track"
          onBulkDelete={onBulkDelete}
          rowActions={{ onDelete, label: (row: Row) => row.title }}
        />
      </PoliciesProvider>
    );
    const rows = () =>
      Array.from(result.container.querySelectorAll<HTMLElement>("tbody tr"));
    return { rows, onDelete, onBulkDelete };
  }

  it("skips confirmation for row and bulk deletes when the table's kind disables confirmDeletes", async () => {
    const { rows, onDelete, onBulkDelete } = renderUnder("track");

    await chooseRowDelete(rows()[0], "Delete");
    expect(onDelete).toHaveBeenCalledWith(10, '"One"');
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await selectRows(0, 1);
    await tick(() =>
      fireEvent.click(screen.getByRole("button", { name: /^Delete/ }))
    );
    expect(onBulkDelete).toHaveBeenCalledWith({ ids: [10, 11] });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("still confirms when only another kind's confirmDeletes is off", async () => {
    const { rows, onDelete } = renderUnder("collection");

    await chooseRowDelete(rows()[0], "Delete");

    expect(await dialog('Delete "One"?')).toBeTruthy();
    expect(onDelete).not.toHaveBeenCalled();
  });
});
