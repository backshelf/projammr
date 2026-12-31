import { customField } from "@/fields/custom-field-fixture";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import type { PageResult } from "../generic-table-types";
import {
  columns,
  DataTable,
  deferredLoad,
  renderGrid,
  type Row,
  rowsOf,
} from "../test-support";

const { createAppColumnHelper } = await import("../data-table-hook");
const { customFieldColumns } = await import("../custom-field-columns");

// happy-dom starts on about:blank, where `history.replaceState` is ignored, so
// the location is set through the window's own controller.
type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

const saved: { blob: Blob; name: string }[] = [];
let restore: (() => void)[] = [];

beforeEach(() => {
  let blob: Blob | null = null;
  const spies = [
    spyOn(URL, "createObjectURL").mockImplementation((value) => {
      blob = value as Blob;
      return "blob:csv";
    }),
    spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      if (blob) saved.push({ blob, name: this.download });
    }),
  ];
  restore = spies.map((spy) => () => spy.mockRestore());
});

afterEach(() => {
  for (const undo of restore) undo();
  saved.length = 0;
  happyDOM.setURL(START_URL);
});

const press = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  });

async function savedLines() {
  expect(saved).toHaveLength(1);
  const text = await saved[0]!.blob.text();
  return text.replace("\uFEFF", "").split("\r\n").slice(0, -1);
}

describe("ExportCsvButton", () => {
  it("writes the rows the filter leaves, with only the columns showing", async () => {
    renderGrid(undefined, undefined, {
      initiallyHiddenColumns: ["status", "notes"],
      children: <DataTable.ExportCsv<Row> name="tracks" />,
    });
    await act(async () => {
      fireEvent.change(screen.getAllByLabelText("Search the table")[0]!, {
        target: { value: "Two" },
      });
    });
    await press();

    expect(await savedLines()).toEqual(["Title,Genre,Mastered", "Two,Pop,No"]);
    expect(saved[0]!.name).toMatch(/^tracks-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("reads every page of a server table, not just the rows loaded", async () => {
    const { load, calls, settle } = deferredLoad();
    const page = (rows: Row[]): PageResult<Row> => ({
      rows,
      rowCount: 3,
      pageSize: 2,
    });
    renderGrid(undefined, undefined, {
      data: rowsOf(1),
      serverPage: { rowCount: 3, load },
      children: <DataTable.ExportCsv<Row> name="tracks" load={load} />,
    });
    const before = calls.length;
    await press();
    await settle(calls[before], page(rowsOf(2)));
    await settle(calls[before + 1], page(rowsOf(1, 3)));

    expect(calls.slice(before).map((call) => call.page)).toEqual([1, 2]);
    expect(
      (await savedLines()).slice(1).map((line) => line.split(",")[0])
    ).toEqual(["Track 1", "Track 2", "Track 3"]);
  });

  it("follows the view: its column order, hidden columns, sort and filters", async () => {
    happyDOM.setURL(
      "http://localhost/?cols=-mastered,-notes,-status&order=genre,title&sort=title.desc&status=3&group=genre"
    );
    const { load, calls, settle } = deferredLoad();
    renderGrid(undefined, undefined, {
      persistStateInUrl: true,
      data: rowsOf(2),
      serverPage: { rowCount: 2, load },
      filterColumns: [
        {
          id: "status",
          label: "Status",
          param: "status",
          options: [{ value: "3", label: "Mixing" }],
        },
      ],
      children: <DataTable.ExportCsv<Row> name="tracks" load={load} />,
    });
    const before = calls.length;
    await press();
    await settle(calls[before], {
      rows: rowsOf(2).toReversed(),
      rowCount: 2,
      pageSize: 50,
    });

    expect(calls[before]?.view).toEqual({
      sort: "title.desc",
      status: "3",
      group: undefined,
    });
    expect(await savedLines()).toEqual([
      "Genre,Title",
      "Pop,Track 2",
      "Rock,Track 1",
    ]);
  });

  it("saves nothing when a page fails to load, and can be tried again", async () => {
    const { load, calls, settle } = deferredLoad();
    renderGrid(undefined, undefined, {
      children: <DataTable.ExportCsv<Row> name="tracks" load={load} />,
    });
    await press();
    await settle(calls[0]);

    expect(saved).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Export CSV" })).toHaveProperty(
      "disabled",
      false
    );
  });

  it("writes a select field's option by its label", async () => {
    type FieldRow = Row & { fields: Record<string, string> };
    const helper = createAppColumnHelper<FieldRow>();
    const mood = customField(1, "Mood", "select", [
      { id: "a1", label: "Dark" },
    ]);
    renderGrid(undefined, undefined, {
      data: rowsOf(1).map((row) => ({ ...row, fields: { cf_1: "a1" } })),
      columns: helper.columns([
        helper.accessor((row) => row.title, { id: "title", header: "Title" }),
        ...customFieldColumns(helper, [mood]),
      ]) as never as typeof columns,
      children: <DataTable.ExportCsv<Row> name="tracks" />,
    });
    await press();

    expect(await savedLines()).toEqual(["Title,Mood", "Track 1,Dark"]);
  });
});
