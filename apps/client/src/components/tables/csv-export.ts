import type { TableSearchParams } from "@/lib/table-params";
import type { RowData } from "@tanstack/react-table";
import { csvFile } from "@workspace/session-diff/csv";
import type { DataTableColumnMeta } from "@workspace/ui/lib/table-config";

import { columnLabel, type LabelledColumn } from "./column-label";
import type { DataTableProps, PageResult } from "./generic-table-types";
import { rowIdOf } from "./row-id";

type LoadPage<TData> = NonNullable<
  DataTableProps<TData & RowData>["serverPage"]
>["load"];

/**
 * Every row a view matches, page after page rather than the loaded window.
 * The view goes in ungrouped, since a grouped page holds only the head of each
 * group. A row an edit elsewhere moved onto the next page is kept once.
 */
export async function everyMatchingRow<TData extends RowData>(
  load: LoadPage<TData>,
  view: TableSearchParams
): Promise<TData[]> {
  const byId = new Map<number | undefined, TData>();
  let read = 0;
  for (let page = 1; ; page++) {
    const result: PageResult<TData> = await load(page, {
      ...view,
      group: undefined,
    });
    for (const row of result.rows) byId.set(rowIdOf(row), row);
    read += result.rows.length;
    if (result.rows.length === 0 || read >= result.rowCount) break;
  }
  return [...byId.values()];
}

/** The slice of a leaf column a CSV reads. */
export type CsvColumn<TData> = LabelledColumn & {
  accessorFn?: (row: TData, index: number) => unknown;
  columnDef: { meta?: DataTableColumnMeta };
};

function cellText(value: unknown): string | number | boolean | null {
  if (value == null) return null;
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "number" || typeof value === "boolean"
    ? value
    : String(value);
}

/**
 * `rows` as a CSV of `columns`, in the order given. A column that shows
 * something other than its own value (a status sorts by its rank, labels by
 * their count) says what to write in its `exportText`; one with no value at
 * all, such as the play button's, is left out.
 */
export function tableCsv<TData>(
  columns: readonly CsvColumn<TData>[],
  rows: readonly TData[]
): string {
  const written = columns.filter((column) => column.accessorFn);
  return csvFile(
    written.map(columnLabel),
    rows.map((row, index) =>
      written.map((column) => {
        const exportText = column.columnDef.meta?.exportText;
        return exportText
          ? exportText(row)
          : cellText(column.accessorFn?.(row, index));
      })
    )
  );
}
