import { describe, expect, it } from "bun:test";

import { selectOptions } from "@/fields/select-fixture";
import type { FieldConfig, FieldKindName } from "@/fields/types";

import { planPaste } from "./paste-cells";

type Config = { type: FieldKindName; saveAs?: string } & FieldConfig;

const COLUMN_IDS = ["title", "bpm", "due", "stage", "done"];
const ROW_IDS = [10, 11, 12];
const CONFIGS: Record<string, Config> = {
  title: { type: "text", required: true },
  bpm: { type: "number" },
  due: { type: "date" },
  stage: { type: "select", options: selectOptions("Draft", "Mixed", "Final") },
  done: { type: "checkbox" },
};

function plan(
  grid: string[][],
  overrides: {
    start?: { row: number; column: number };
    rowIds?: (number | undefined)[];
    columnIds?: string[];
    configs?: Record<string, Config>;
  } = {}
) {
  return planPaste({
    grid,
    columnIds: overrides.columnIds ?? COLUMN_IDS,
    start: overrides.start ?? { row: 0, column: 0 },
    rowIds: overrides.rowIds ?? ROW_IDS,
    configs: overrides.configs ?? CONFIGS,
  });
}

describe("planPaste", () => {
  it("parses and anchors pasted rectangles at the start cell across all field kinds", () => {
    expect(plan([["Song", "120", "2026-01-31", "final", "true"]])).toEqual({
      saves: [
        { rowId: 10, field: "title", value: "Song" },
        { rowId: 10, field: "bpm", value: 120 },
        { rowId: 10, field: "due", value: "2026-01-31" },
        { rowId: 10, field: "stage", value: "Final" },
        { rowId: 10, field: "done", value: true },
      ],
      skipped: 0,
      notEditable: 0,
    });

    expect(
      plan(
        [
          ["130", "2026-02-01"],
          ["140", "2026-02-02"],
        ],
        { start: { row: 1, column: 1 } }
      )
    ).toEqual({
      saves: [
        { rowId: 11, field: "bpm", value: 130 },
        { rowId: 11, field: "due", value: "2026-02-01" },
        { rowId: 12, field: "bpm", value: 140 },
        { rowId: 12, field: "due", value: "2026-02-02" },
      ],
      skipped: 0,
      notEditable: 0,
    });
  });

  it("skips blanks on required cells and clears optional cells to null", () => {
    expect(plan([["  ", "120"]])).toEqual({
      saves: [{ rowId: 10, field: "bpm", value: 120 }],
      skipped: 1,
      notEditable: 0,
    });

    expect(plan([["Song", ""]]).saves).toEqual([
      { rowId: 10, field: "title", value: "Song" },
      { rowId: 10, field: "bpm", value: null },
    ]);
  });

  it("rejects invalid values per kind while saving valid cells from the same paste", () => {
    expect(plan([["", "abc", "2026-02-30", "Mastered", "yes"]])).toEqual({
      saves: [],
      skipped: 5,
      notEditable: 0,
    });

    const { saves, skipped } = plan([
      ["Song", "abc", "31/01/2026"],
      ["Other", "90", "2026-01-31"],
    ]);
    expect(saves).toEqual([
      { rowId: 10, field: "title", value: "Song" },
      { rowId: 11, field: "title", value: "Other" },
      { rowId: 11, field: "bpm", value: 90 },
      { rowId: 11, field: "due", value: "2026-01-31" },
    ]);
    expect(skipped).toBe(2);
  });

  it("parses checkbox true/false/blank and skips other text", () => {
    const { saves, skipped } = plan(
      [["yes"], ["1"], ["false"], ["TRUE"], [""]],
      {
        columnIds: ["done"],
        rowIds: [1, 2, 3, 4, 5],
        configs: { done: CONFIGS.done! },
      }
    );
    expect(saves).toEqual([
      { rowId: 3, field: "done", value: false },
      { rowId: 4, field: "done", value: true },
      { rowId: 5, field: "done", value: false },
    ]);
    expect(skipped).toBe(2);
  });

  it("counts columns with no config as notEditable, and silently passes over status or unregistered kinds", () => {
    const noBpm = Object.fromEntries(
      Object.entries(CONFIGS).filter(([columnId]) => columnId !== "bpm")
    );
    expect(
      plan([["Song", "not read", "2026-01-31"]], { configs: noBpm })
    ).toEqual({
      saves: [
        { rowId: 10, field: "title", value: "Song" },
        { rowId: 10, field: "due", value: "2026-01-31" },
      ],
      skipped: 0,
      notEditable: 1,
    });

    const statusAndUnknown: Record<string, Config> = {
      ...CONFIGS,
      bpm: { type: "status", statuses: [] },
      due: { type: "not-a-kind" as FieldKindName },
    };
    expect(
      plan([["Song", "3", "x", "Draft"]], { configs: statusAndUnknown })
    ).toEqual({
      saves: [
        { rowId: 10, field: "title", value: "Song" },
        { rowId: 10, field: "stage", value: "Draft" },
      ],
      skipped: 0,
      notEditable: 0,
    });
  });

  it("clips cells past the last row or navigable column without counting out-of-bounds cells", () => {
    expect(
      plan(
        [
          ["abc", "extra"],
          ["abc", "extra"],
        ],
        {
          rowIds: [10],
          columnIds: ["title", "bpm"],
          start: { row: 0, column: 1 },
        }
      )
    ).toEqual({ saves: [], skipped: 1, notEditable: 0 });

    expect(plan([["A"], ["B"]], { rowIds: [undefined, 11] })).toEqual({
      saves: [{ rowId: 11, field: "title", value: "B" }],
      skipped: 0,
      notEditable: 0,
    });
  });

  it("writes to config.saveAs when a column saves under a different API field than its sort/column id", () => {
    expect(
      plan([["Ableton Live"]], {
        rowIds: [10],
        columnIds: ["daw"],
        configs: {
          daw: { type: "suggest", saveAs: "dawName", suggestions: [] },
        },
      })
    ).toEqual({
      saves: [{ rowId: 10, field: "dawName", value: "Ableton Live" }],
      skipped: 0,
      notEditable: 0,
    });
  });
});
