import { act, fireEvent, screen, within } from "@testing-library/react";
import { customField } from "@/fields/custom-field-fixture";
import { describe, expect, it, mock } from "bun:test";

import { press, renderGrid, type Row } from "./test-support";

const { createAppColumnHelper } = await import("./data-table-hook");
const { customFieldColumns, CUSTOM_FIELDS_GROUP } =
  await import("./custom-field-columns");
const { customFieldCells } = await import("./custom-field-parts");

type FieldRow = Row & { fields: Record<string, string | number | boolean> };

const FIELDS = [
  customField(4, "Cleared", "checkbox"),
  customField(6, "Notes", "text"),
  customField(1, "Mood", "select", [
    { id: "a1", label: "Dark" },
    { id: "b2", label: "Mellow" },
  ]),
];

const helper = createAppColumnHelper<FieldRow>();
const COLUMNS = helper.columns([
  helper.accessor((row) => row.title, { id: "title", header: "Title" }),
  ...customFieldColumns(helper, FIELDS),
]);

const DATA: FieldRow[] = [
  {
    id: 10,
    title: "One",
    statusId: null,
    genre: "Rock",
    mastered: false,
    notes: "",
    fields: { cf_4: true, cf_6: "vocal comp", cf_1: "gone9" },
  },
  {
    id: 11,
    title: "Two",
    statusId: null,
    genre: "Pop",
    mastered: false,
    notes: "",
    fields: {},
  },
];

function renderFields(onCellSave = mock(async () => true)) {
  const result = renderGrid(undefined, undefined, {
    data: DATA as Row[],
    columns: COLUMNS as never,
    editableCells: customFieldCells(FIELDS),
    onCellSave,
  });
  return { ...result, onCellSave };
}

describe("DataTable custom fields", () => {
  it("renders values, dashes for unset fields, and raw ids for removed select options", () => {
    const { cell } = renderFields();
    expect(cell("10::cf_6").textContent).toContain("vocal comp");
    expect(cell("11::cf_6").textContent).toContain("—");
    expect(cell("10::cf_1").textContent).toContain("gone9");
  });

  it("groups custom field columns under Fields in the column menu", async () => {
    renderFields();
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Columns/ })[0]!);
    });
    const group = screen.getByRole("group", { name: CUSTOM_FIELDS_GROUP });
    expect(within(group).getByText("Cleared")).toBeTruthy();
    expect(within(group).queryByText("Title")).toBeNull();
    expect(
      within(group).getByRole("button", { name: "Move Cleared up" })
    ).toHaveProperty("disabled", true);
  });

  it("toggles custom checkbox cells from true to false and unset to true", () => {
    const { cell, onCellSave } = renderFields();
    const control = (element: HTMLElement) => {
      const found = element.querySelector<HTMLElement>("[data-cell-control]");
      if (!found) throw new Error("no cell control");
      return found;
    };

    expect(control(cell("10::cf_4")).textContent).toContain("Toggle Cleared");
    press(control(cell("10::cf_4")));
    expect(onCellSave).toHaveBeenCalledWith(10, "cf_4", false);

    press(control(cell("11::cf_4")));
    expect(onCellSave).toHaveBeenCalledWith(11, "cf_4", true);
  });

  it("patches the selection's fields bag from the bulk bar's Set field…", async () => {
    const onBulkPatch = mock(async () => ({ ok: true, count: 2 }));
    renderGrid(undefined, undefined, {
      data: DATA as Row[],
      columns: COLUMNS as never,
      editableCells: customFieldCells(FIELDS),
      enableSelection: true,
      bulkFields: FIELDS,
      onBulkPatch,
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Select all loaded rows" })
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set field…" }));
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to selection" })
      );
    });

    expect(onBulkPatch).toHaveBeenCalledWith(
      { ids: [10, 11] },
      { fields: { cf_4: false } }
    );
  });

  describe("optimistic save", () => {
    async function edit(
      cell: (key: string) => HTMLElement,
      key: string,
      value: string
    ) {
      press(cell(key));
      fireEvent.keyDown(cell(key), { key: "Enter" });
      const input = cell(key).querySelector("input");
      if (!input) throw new Error("no editor");
      fireEvent.change(input, { target: { value } });
      await act(async () => {
        fireEvent.keyDown(input, { key: "Enter" });
      });
    }

    it("writes new values into the fields bag and drops cleared keys", async () => {
      const { cell, onCellSave } = renderFields();

      await edit(cell, "11::cf_6", "needs a master");
      expect(onCellSave).toHaveBeenCalledWith(11, "cf_6", "needs a master");
      expect(cell("11::cf_6").textContent).toContain("needs a master");

      await edit(cell, "10::cf_6", "");
      expect(onCellSave).toHaveBeenCalledWith(10, "cf_6", null);
      expect(cell("10::cf_6").textContent).toContain("—");
    });

    it("rolls the fields bag back when the save fails", async () => {
      const { cell } = renderFields(mock(async () => false));

      await edit(cell, "10::cf_6", "rejected");
      const input = cell("10::cf_6").querySelector("input");
      if (!input) throw new Error("no editor");
      await act(async () => {
        fireEvent.keyDown(input, { key: "Escape" });
      });

      expect(cell("10::cf_6").textContent).toContain("vocal comp");
    });
  });
});
