import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import {
  DATA,
  deferredLoad,
  mixing,
  press,
  renderGrid,
  type Row,
  rowsOf,
  stateProbe,
} from "./test-support";

function deferredSave() {
  let settle: (ok: boolean) => void = () => {};
  const save = mock(
    () =>
      new Promise<boolean>((resolve) => {
        settle = resolve;
      })
  );
  return {
    save,
    settle: (ok: boolean) =>
      act(async () => {
        settle(ok);
      }),
  };
}

describe("DataTable optimistic save", () => {
  const box = (cell: HTMLElement) =>
    cell.querySelector<HTMLInputElement>("input[type='checkbox']");

  const toggleMastered = (cell: (key: string) => HTMLElement, id: number) => {
    const control = cell(`${id}::mastered`).querySelector<HTMLElement>(
      "[data-cell-control]"
    );
    if (!control) throw new Error("no cell control");
    press(control);
  };

  it("shows edits optimistically, rolls back a failed row, and keeps concurrent edits on other rows", async () => {
    const settlers: Array<(ok: boolean) => void> = [];
    const save = mock(
      () =>
        new Promise<boolean>((resolve) => {
          settlers.push(resolve);
        })
    );
    const { cell } = renderGrid(undefined, undefined, { onCellSave: save });

    await act(async () => {
      toggleMastered(cell, 10);
    });
    await act(async () => {
      toggleMastered(cell, 11);
    });
    expect(save).toHaveBeenCalledWith(10, "mastered", true);
    expect(box(cell("10::mastered"))?.checked).toBe(true);
    expect(box(cell("11::mastered"))?.checked).toBe(true);

    await act(async () => {
      settlers[0]?.(false);
    });
    expect(box(cell("10::mastered"))?.checked).toBe(false);
    expect(box(cell("11::mastered"))?.checked).toBe(true);

    await act(async () => {
      settlers[1]?.(true);
    });
    expect(box(cell("11::mastered"))?.checked).toBe(true);
  });

  it("patches a status edit through the kind's optimistic patch and rolls it back on failure", async () => {
    const { save, settle } = deferredSave();
    const { cell } = renderGrid(undefined, undefined, { onCellSave: save });
    expect(cell("11::status").textContent).toContain("none");

    press(cell("11::status"));
    await act(async () => {
      fireEvent.keyDown(cell("11::status"), { key: "Enter" });
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("option", { name: /Mixing/ }));
    });

    expect(save).toHaveBeenCalledWith(11, "statusId", mixing.id);
    expect(cell("11::status").textContent).toMatch(/mixing/i);

    await settle(false);
    expect(cell("11::status").textContent).toContain("none");
    expect(cell("11::status").textContent).not.toMatch(/mixing/i);
  });
});

describe("DataTable selection follows the loaded rows", () => {
  const THIRD: Row = {
    id: 12,
    title: "Three",
    statusId: null,
    genre: "Rock",
    mastered: false,
    notes: "third",
  };
  const THREE = [...DATA, THIRD];

  const selectRows = async (...indexes: number[]) => {
    for (const index of indexes) {
      await act(async () => {
        fireEvent.click(
          screen.getAllByRole("checkbox", { name: "Select row" })[index]!
        );
      });
    }
  };
  const bar = () =>
    screen.queryByText(/ selected$/, {
      ignore: "script, style, [role=status]",
    });

  it("prunes removed rows from the selection while preserving still-loaded ones", async () => {
    const { rerender, gridFor } = renderGrid(undefined, undefined, {
      data: THREE,
      enableSelection: true,
    });
    await selectRows(0, 1);
    expect(bar()?.textContent).toContain("2");

    await act(async () => {
      rerender(gridFor({ data: [DATA[0]!, DATA[1]!] }));
    });
    expect(bar()?.textContent).toContain("2");

    await act(async () => {
      rerender(gridFor({ data: [DATA[0]!, THIRD] }));
    });
    expect(bar()?.textContent).toContain("1");
    expect(bar()?.textContent).not.toContain("2");
  });

  it("resets selection when every selected row leaves the data", async () => {
    const { rerender, gridFor } = renderGrid(undefined, undefined, {
      data: THREE,
      enableSelection: true,
    });
    await selectRows(0, 1);

    await act(async () => {
      rerender(gridFor({ data: [THIRD] }));
    });
    await selectRows(0);

    expect(bar()?.textContent).toBe("1 row selected");
  });

  it("keeps the selection across appended pages through a refetch for ids still loaded", async () => {
    const { load, calls, settle } = deferredLoad();
    const probe = stateProbe();
    const { rerender, gridFor } = renderGrid(undefined, undefined, {
      data: rowsOf(2),
      enableSelection: true,
      persistStateInUrl: false,
      serverPage: { rowCount: 4, load },
      children: <probe.Probe />,
    });
    let appended: Promise<void> | undefined;
    await act(async () => {
      appended = probe.state().loadMore();
    });
    await settle(calls[0], { rows: rowsOf(2, 3), rowCount: 4, pageSize: 2 });
    await appended;

    await selectRows(0, 3);
    expect(bar()?.textContent).toContain("2");

    await act(async () => {
      rerender(gridFor({ data: rowsOf(2, 2) }));
    });
    expect(bar()?.textContent).toContain("2");

    await settle(calls[1], { rows: rowsOf(2, 2), rowCount: 3, pageSize: 2 });
    await settle(calls[2], { rows: rowsOf(1, 4), rowCount: 3, pageSize: 2 });

    expect(bar()?.textContent).toContain("1");
    expect(bar()?.textContent).not.toContain("2");
  });
});
