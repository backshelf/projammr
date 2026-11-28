import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

import type { TableRowModel } from "./data-table-context";
import { EXPAND_COLUMN, SELECT_COLUMN } from "./leading-columns";
import { columns, DATA, type Row } from "./test-support";

const { useTableSections, useTableView } = await import("./use-table-view");

function fakeRow(row: Row, depth = 0): TableRowModel<Row> {
  return { original: row, depth } as unknown as TableRowModel<Row>;
}

describe("useTableView & useTableSections", () => {
  it("prepends disclosure before selection leading columns when enabled", () => {
    const { result: both } = renderHook(() =>
      useTableView(
        {
          columns,
          subRows: { getRows: () => [], cells: {} },
        },
        true
      )
    );
    expect(both.current.columns[0]?.id).toBe(EXPAND_COLUMN.id);
    expect(both.current.columns[1]?.id).toBe(SELECT_COLUMN.id);
    expect(both.current.config.leadingColumnCount).toBe(2);
  });

  it("computes section drill-in using only depth-0 rows so expanded children do not mask Show all", () => {
    const pageRows = [
      fakeRow(DATA[0]!, 0),
      fakeRow(DATA[0]!, 1),
      fakeRow(DATA[1]!, 0),
    ];

    const { result } = renderHook(() =>
      useTableSections<Row>({
        pageRows,
        groupingEnabled: true,
        activeGroupKey: "genre",
        groupFilterParam: "genre",
        getRowGroupKey: (row) => row.genre,
        serverGroups: [
          { key: "Rock", label: "Rock", count: 2 },
          { key: "Pop", label: "Pop", count: 1 },
        ],
      })
    );

    expect(result.current.topLevelRows).toHaveLength(2);
    expect(result.current.drillInFor(result.current.sections![0]!)).toEqual({
      param: "genre",
      value: "Rock",
    });
    expect(result.current.drillInFor(result.current.sections![1]!)).toBeNull();
  });
});
