import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { defineCommands, GLOBAL } from "@/components/commands/define";
import { SEEDED_SCALE } from "@/fields/priority-fixture";
import type { ComponentProps } from "react";
import {
  columns,
  DATA,
  EDITABLE,
  NAVIGABLE,
  press,
  pressHotkey,
  routerMock,
  type Row,
  TestDataTable,
} from "./test-support";

const seek = mock();
const SEEK = defineCommands(GLOBAL, [
  {
    id: "seek-forward",
    label: "Seek",
    group: "Playback",
    keys: ["ArrowRight"],
    run: seek,
  },
]);

function renderKeys() {
  const result = render(
    <TestDataTable
      enableSelection
      data={DATA}
      columns={columns}
      persistStateInUrl={false}
      editableCells={EDITABLE}
      navigableColumns={NAVIGABLE}
      onCellSave={mock(async () => true)}
      extraCommands={SEEK}
      peek={{
        toPeekRow: (row) => ({ id: row.id, title: row.title }),
        href: (row) => `/track/${row.id}`,
        titleField: "title",
      }}
    />
  );
  const cell = (key: string) => {
    const element = result.container.querySelector<HTMLElement>(
      `[data-cell="${key}"]`
    );
    if (!element) throw new Error(`no cell ${key}`);
    return element;
  };
  return { ...result, cell };
}

const { createDataTableHelper } =
  await import("@workspace/ui/lib/table-config");
const priorityHelper = createDataTableHelper<Row>();
const withPriority = [
  ...columns,
  priorityHelper.accessor(() => null, { id: "priority", header: "Priority" }),
];
const PRIORITY_EDITABLE = {
  ...EDITABLE,
  priority: { type: "priority" as const, priorityLevels: SEEDED_SCALE },
};

function renderRowKeys(
  overrides: Partial<ComponentProps<typeof TestDataTable<Row>>> = {}
) {
  const result = render(
    <TestDataTable
      data={DATA}
      columns={withPriority}
      persistStateInUrl={false}
      editableCells={PRIORITY_EDITABLE}
      navigableColumns={[...NAVIGABLE, "priority"]}
      onCellSave={mock(async () => true)}
      {...overrides}
    />
  );
  const cell = (key: string) => {
    const element = result.container.querySelector<HTMLElement>(
      `[data-cell="${key}"]`
    );
    if (!element) throw new Error(`no cell ${key}`);
    return element;
  };
  return { ...result, cell };
}

const settle = () =>
  act(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  );
const statusMenu = () => document.querySelector('[role="listbox"]');

describe("the table's status and priority keys", () => {
  it("opens the cursor row's status control on s and priority editor on !", async () => {
    const { cell } = renderRowKeys();
    pressHotkey("j");

    pressHotkey("s");
    await settle();
    expect(statusMenu()).not.toBeNull();

    pressHotkey("j");
    pressHotkey("!");
    expect(
      cell("11::priority").querySelector("[role=combobox]")
    ).not.toBeNull();
    expect(cell("10::priority").querySelector("[role=combobox]")).toBeNull();
  });

  it("does nothing on s or ! without a cursor row or while their columns are hidden", async () => {
    const noCursor = renderRowKeys();
    pressHotkey("s");
    pressHotkey("!");
    await settle();
    expect(statusMenu()).toBeNull();
    expect(
      noCursor.cell("10::priority").querySelector("[role=combobox]")
    ).toBeNull();
    noCursor.unmount();

    const hidden = renderRowKeys({
      initiallyHiddenColumns: ["status", "priority"],
    });
    pressHotkey("j");
    pressHotkey("s");
    pressHotkey("!");
    await settle();
    expect(statusMenu()).toBeNull();
    expect(hidden.container.querySelector("[role=combobox]")).toBeNull();
  });
});

describe("the grid's keys against the table's and the player's", () => {
  it("opens the editor on Enter for an editable focused cell even when the pointer was already in the grid", () => {
    const { cell, container } = renderKeys();
    pressHotkey("j");
    const wrapper = container
      .querySelector('[role="grid"]')
      ?.closest('[data-slot="table-container"]')?.parentElement;
    if (wrapper) fireEvent.pointerEnter(wrapper);
    press(cell("10::title"));

    fireEvent.keyDown(cell("10::title"), { key: "Enter" });

    expect(cell("10::title").querySelector("input")).not.toBeNull();
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("leaves Enter on a read-only focused cell to the table's open-row", () => {
    const { cell } = renderKeys();
    pressHotkey("j");
    press(cell("10::notes"));

    fireEvent.keyDown(cell("10::notes"), { key: "Enter" });

    expect(cell("10::notes").querySelector("input")).toBeNull();
    expect(routerMock.push).toHaveBeenCalledWith("/track/10");
  });

  it("routes ArrowRight to cell selection when a cell holds focus, and to the player otherwise", () => {
    const { cell } = renderKeys();
    seek.mockClear();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(seek).toHaveBeenCalledTimes(1);

    seek.mockClear();
    press(cell("10::title"));
    fireEvent.keyDown(cell("10::title"), { key: "ArrowRight" });
    expect(seek).not.toHaveBeenCalled();
    expect(cell("10::status").hasAttribute("data-selected")).toBe(true);
  });

  it("gives a picker cell its focus back when Escape closes the picker", async () => {
    const { cell } = renderRowKeys();
    press(cell("10::priority"));
    fireEvent.keyDown(cell("10::priority"), { key: "Enter" });
    await settle();
    const list = document.querySelector<HTMLElement>('[role="listbox"]')!;
    const option = list.querySelector<HTMLElement>('[role="option"]')!;
    act(() => option.focus());

    fireEvent.keyDown(option, { key: "Escape" });
    await settle();
    await settle();

    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(cell("10::priority"));
  });

  it("steps over the columns no cell of which can be selected", async () => {
    const { cell } = renderRowKeys({
      columns: [
        ...columns,
        priorityHelper.accessor(() => "", { id: "waiting", header: "Waiting" }),
        priorityHelper.accessor(() => "", { id: "length", header: "Length" }),
        withPriority.at(-1)!,
      ],
      navigableColumns: ["title", "notes", "priority"],
    });
    press(cell("10::notes"));

    fireEvent.keyDown(cell("10::notes"), { key: "ArrowRight" });
    expect(cell("10::priority").hasAttribute("data-selected")).toBe(true);
    await settle();
    expect(document.activeElement).toBe(cell("10::priority"));

    fireEvent.keyDown(cell("10::priority"), { key: "ArrowLeft" });
    expect(cell("10::notes").hasAttribute("data-selected")).toBe(true);
  });

  it("stops ArrowRight/ArrowLeft on a column resize separator from reaching cell selection or the player", () => {
    const { cell, getByRole } = renderKeys();
    press(cell("10::title"));
    seek.mockClear();

    const separator = getByRole("separator", { name: "Resize Title column" });
    separator.focus();
    fireEvent.keyDown(separator, { key: "ArrowRight" });

    expect(seek).not.toHaveBeenCalled();
    expect(cell("10::status").hasAttribute("data-selected")).toBe(false);
  });

  it("selects rows on mod+a with no focused cell, and cells when a cell holds focus", () => {
    const noCell = renderKeys();
    pressHotkey("mod+a");
    const rowBoxes = noCell.getAllByLabelText(
      "Select row"
    ) as HTMLInputElement[];
    expect(rowBoxes.length).toBeGreaterThan(0);
    expect(rowBoxes.every((box) => box.checked)).toBe(true);
    noCell.unmount();

    const withCell = renderKeys();
    pressHotkey("j");
    press(withCell.cell("10::title"));
    fireEvent.keyDown(withCell.cell("10::title"), { key: "a", ctrlKey: true });

    expect(withCell.cell("11::status").hasAttribute("data-selected")).toBe(
      true
    );
    const boxes = withCell.getAllByLabelText(
      "Select row"
    ) as HTMLInputElement[];
    expect(boxes.some((box) => box.checked)).toBe(false);
  });
});
