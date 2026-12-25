"use client";

import { toastActionResult } from "@/lib/action-toast";
import { datedFileName, downloadBlob } from "@/lib/download";
import { Download } from "@backshelf/icons";
import type { RowData } from "@tanstack/react-table";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { useState } from "react";

import { type CsvColumn, everyMatchingRow, tableCsv } from "../csv-export";
import { useDataTable } from "../data-table-context";
import type { DataTableProps } from "../generic-table-types";

/**
 * Downloads the table as it stands, as a CSV: every row its search and filters
 * match, in its sort, with the columns that are showing in the order they
 * show. `load` reads the rows past the loaded window; without it the table
 * holds them all already.
 */
export function ExportCsvButton<TData extends RowData, TChild = never>({
  name,
  load,
}: {
  /** What the file is called, before the date. */
  name: string;
  load?: NonNullable<DataTableProps<TData, TChild>["serverPage"]>["load"];
}) {
  const { table, urlState, hasRows } = useDataTable<TData, TChild>();
  const [pending, setPending] = useState(false);

  const download = async () => {
    setPending(true);
    try {
      const rows = load
        ? await everyMatchingRow<TData>(load, urlState.viewParams())
        : table.getPreExpandedRowModel().rows.map((row) => row.original);
      const csv = tableCsv<TData>(
        table.getVisibleLeafColumns() as CsvColumn<TData>[],
        rows
      );
      downloadBlob(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
        datedFileName(name, "csv", new Date())
      );
    } catch {
      toastActionResult({ ok: false, message: "Couldn't export the table" });
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending || !hasRows}
      aria-busy={pending || undefined}
      onClick={() => void download()}
    >
      {pending ? (
        <Spinner aria-hidden data-icon="inline-start" />
      ) : (
        <Download aria-hidden data-icon="inline-start" />
      )}
      Export CSV
    </Button>
  );
}
