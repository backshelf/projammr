"use client";

import { ArrowDown, ArrowsUpDown, ArrowUp } from "@backshelf/icons";
import type { RowData } from "@tanstack/react-table";
import { Button } from "@workspace/ui/components/button";
import { Empty, EmptyHeader, EmptyTitle } from "@workspace/ui/components/empty";
import {
  PINNED_CELL,
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { cn } from "@workspace/ui/lib/utils";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import { useDataTable } from "../data-table-context";
import { useTableAtom } from "../data-table-hook";
import { isLeadingColumnId } from "../leading-columns";
import { Draft } from "./Draft";
import { GridSections } from "./GridSections";

/**
 * The grid tier of the table: the keyboard, paste and pointer wrapper around a
 * header with sorting and resizing, the pinned column and the row-actions
 * spacer, and the body. The draft toggle and the empty state follow it.
 *
 * The wrapper and table are withheld on the card tier; the toggle withholds
 * itself there, and the empty state shows on both tiers.
 */
export function Grid<TData extends RowData, TChild = never>(): ReactNode {
  const { showCards, hasRows, emptyText } = useDataTable<TData, TChild>();

  return (
    <>
      {!showCards && <GridTable<TData, TChild> />}

      <Draft<TData, TChild> />

      {!hasRows && (
        <div className="sticky left-0 w-full">
          <Empty className="border-0 py-10">
            <EmptyHeader>
              <EmptyTitle>{emptyText}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        </div>
      )}
    </>
  );
}

function GridTable<TData extends RowData, TChild = never>(): ReactNode {
  const {
    table,
    cellGrid,
    gridRef,
    gridHandlers,
    rowActions,
    pinnedColumnId,
    sections,
    totalRows,
  } = useDataTable<TData, TChild>();

  // Until the client has answered, a phone would paint one frame of the grid
  // at its full width — the server renders the desktop layout because it has
  // no viewport to read. Below the phone breakpoint the grid is held invisible
  // for that frame, so what flashes is nothing rather than a 1200px table.
  const hydrated = useHydrated();

  // Measure the scroll container so the pinned identity column (`title`/`name`)
  // always receives at least its explicit `header.getSize()` under CSS
  // `table-layout: fixed` and absorbs any surplus width when the viewport is
  // wider than the sum of all columns.
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => setContainerWidth(Math.floor(el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [gridRef]);

  const columnSizing = useTableAtom(table.atoms.columnSizing);
  // Subscribe to resize drag state so header resize handles highlight live.
  useTableAtom(table.atoms.columnResizing);

  const visibleLeafColumns = table.getVisibleLeafColumns();
  const totalSize = table.getTotalSize();
  const hasFlexFill = visibleLeafColumns.some(
    (column) =>
      (column.id === "title" || column.id === "name") &&
      columnSizing[column.id] == null
  );
  const tableWidth = Math.max(containerWidth, totalSize);
  const flexExtraWidth = hasFlexFill ? Math.max(0, tableWidth - totalSize) : 0;

  // Index-based CSS custom properties let every body cell bind its width
  // without re-rendering rows on resize frames or container width changes,
  // while avoiding punctuation issues from custom-field column IDs.
  const tableStyle: CSSProperties & Record<`--${string}`, string> = {
    width: tableWidth,
  };
  visibleLeafColumns.forEach((column, index) => {
    const flexFill =
      (column.id === "title" || column.id === "name") &&
      columnSizing[column.id] == null;
    const width = flexFill
      ? column.getSize() + flexExtraWidth
      : column.getSize();
    tableStyle[`--col-${index}-size`] = `${width}px`;
  });

  // `aria-rowcount` counts every `row`-rolled `<tr>` a screen reader could
  // reach, the header included: grouped, that is a header per section plus
  // its own rows — the flattened list `GridSections` virtualises over, not
  // `totalRows`, which counts entities and not their section headers.
  // Ungrouped, an expanded row's children are rows too, each with an index.
  const bodyRowCount = sections
    ? sections.reduce((count, section) => count + 1 + section.rows.length, 0)
    : totalRows +
      table.getRowModel().rows.filter((row) => row.depth > 0).length;

  return (
    <div
      ref={gridRef}
      onKeyDown={cellGrid.onKeyDown}
      onPaste={cellGrid.onPaste}
      {...gridHandlers}
    >
      {/* One description for every editable cell to point at, rather
          than the same sentence repeated inside each of them. */}
      <span id={cellGrid.editHintId} className="sr-only">
        Press Enter to edit
      </span>
      <Table
        variant="entity"
        role="grid"
        aria-rowcount={bodyRowCount + 1}
        className={cn("table-fixed", !hydrated && "phone:invisible")}
        style={tableStyle}
      >
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} role="row" aria-rowindex={1}>
              {headerGroup.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const Icon =
                  sorted === "asc"
                    ? ArrowUp
                    : sorted === "desc"
                      ? ArrowDown
                      : ArrowsUpDown;
                const hideSortIndicator =
                  header.column.columnDef.meta?.hideSortIndicator ?? false;
                const flexFill =
                  (header.column.id === "title" ||
                    header.column.id === "name") &&
                  columnSizing[header.column.id] == null;
                const columnWidth = flexFill
                  ? header.getSize() + flexExtraWidth
                  : header.getSize();
                const headerTitle =
                  typeof header.column.columnDef.header === "string" &&
                  header.column.columnDef.header.length > 0
                    ? header.column.columnDef.header
                    : undefined;

                return (
                  <TableHead
                    key={header.id}
                    role="columnheader"
                    colSpan={header.colSpan}
                    style={{ width: columnWidth }}
                    className={cn(
                      "relative",
                      isLeadingColumnId(header.column.id) &&
                        "px-0 text-center [&>*]:mx-auto",
                      header.column.id === pinnedColumnId &&
                        cn(PINNED_CELL, "z-3")
                    )}
                    data-slot={
                      header.column.id === pinnedColumnId ? "pinned" : undefined
                    }
                  >
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        title={headerTitle}
                        className="max-w-full"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <span className="truncate">
                          <table.FlexRender header={header} />
                        </span>
                        {!hideSortIndicator && <Icon className="shrink-0" />}
                      </Button>
                    ) : (
                      <span className="block truncate" title={headerTitle}>
                        <table.FlexRender header={header} />
                      </span>
                    )}
                    {header.column.getCanResize() && (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Resize ${header.column.id} column`}
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          "absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none bg-rule select-none fine:opacity-0 fine:motion-reveal fine:hover:opacity-100 coarse:hidden",
                          header.column.getIsResizing() && "bg-art opacity-100"
                        )}
                      />
                    )}
                  </TableHead>
                );
              })}
              {rowActions && (
                <TableHead
                  role="columnheader"
                  className="sticky right-0 z-4 w-0 p-0"
                  style={{ width: 0, padding: 0 }}
                >
                  <span className="sr-only">Row actions</span>
                </TableHead>
              )}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          <GridSections<TData, TChild> />
        </TableBody>
      </Table>
    </div>
  );
}
