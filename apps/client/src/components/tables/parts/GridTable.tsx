"use client";

import { ArrowDown, ArrowsUpDown, ArrowUp } from "@backshelf/icons";
import type { RowData } from "@tanstack/react-table";
import { Button } from "@workspace/ui/components/button";
import { Popover, PopoverContent } from "@workspace/ui/components/popover";
import {
  PINNED_CELL,
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
import { observeDebouncedResize } from "@workspace/ui/lib/resize-observer";
import { dataTableDefaultColumn } from "@workspace/ui/lib/table-config";
import { cn } from "@workspace/ui/lib/utils";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { columnLabel } from "../column-label";
import { useDataTable } from "../data-table-context";
import { useTableAtom } from "../data-table-hook";
import { isLeadingColumnId } from "../leading-columns";
import { shownSort, toggleShownSort } from "../shown-sort";
import { useCellGrid } from "../use-cell-grid";
import { CellGridProvider } from "./cell-grid-context";
import { GridSections } from "./GridSections";

const RESIZE_STEP_PX = 16;
const RESIZE_LARGE_STEP_PX = 48;

type ResizableHeader = {
  getSize: () => number;
  getResizeHandler: () => (event: unknown) => void;
  column: {
    id: string;
    columnDef: {
      header?: unknown;
      minSize?: number;
      maxSize?: number;
    };
    getIsResizing: () => boolean;
  };
};

/**
 * Keyboard- and single-pointer-operable column resize handle. Preserves pointer
 * drag via `header.getResizeHandler()`, adds Arrow/Shift+Arrow/Home/End sizing
 * on the focusable separator, and opens a compact Narrow/Widen/Reset popover on
 * click, Enter, or Space.
 */
function ColumnResizeHandle({
  header,
  isCustomSized,
  onSetSize,
  onResetSize,
}: {
  header: ResizableHeader;
  isCustomSized: boolean;
  onSetSize: (width: number) => void;
  onResetSize: () => void;
}) {
  const [open, setOpen] = useState(false);
  const separatorRef = useRef<HTMLSpanElement>(null);
  const sizeOnDownRef = useRef<number | null>(null);

  const label = columnLabel(header.column);
  const minSize =
    header.column.columnDef.minSize ?? dataTableDefaultColumn.minSize;
  const maxSize =
    header.column.columnDef.maxSize ?? dataTableDefaultColumn.maxSize;
  const currentSize = Math.round(header.getSize());
  const clampSize = (size: number) =>
    Math.min(maxSize, Math.max(minSize, size));
  const resizeHandler = header.getResizeHandler();

  const handlePointerStart = (
    event: ReactMouseEvent<HTMLSpanElement> | ReactTouchEvent<HTMLSpanElement>
  ) => {
    sizeOnDownRef.current = header.getSize();
    resizeHandler(event);
  };

  const handleClick = (event: ReactMouseEvent<HTMLSpanElement>) => {
    event.stopPropagation();
    const downSize = sizeOnDownRef.current;
    sizeOnDownRef.current = null;
    if (downSize !== null && downSize !== header.getSize()) return;
    setOpen((prev) => !prev);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? RESIZE_LARGE_STEP_PX : RESIZE_STEP_PX;
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        event.stopPropagation();
        onSetSize(clampSize(currentSize - step));
        return;
      case "ArrowRight":
        event.preventDefault();
        event.stopPropagation();
        onSetSize(clampSize(currentSize + step));
        return;
      case "Home":
        event.preventDefault();
        event.stopPropagation();
        onSetSize(minSize);
        return;
      case "End":
        event.preventDefault();
        event.stopPropagation();
        onSetSize(maxSize);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        event.stopPropagation();
        setOpen(true);
        return;
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span
        ref={separatorRef}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={`Resize ${label} column`}
        aria-valuenow={currentSize}
        aria-valuemin={minSize}
        aria-valuemax={maxSize}
        aria-valuetext={`${currentSize} pixels`}
        onMouseDown={handlePointerStart}
        onTouchStart={handlePointerStart}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={cn(
          "absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none bg-rule select-none",
          "fine:opacity-0 fine:motion-reveal fine:hover:opacity-100",
          "coarse:w-2.5 coarse:opacity-100 coarse:after:absolute coarse:after:-inset-x-2 coarse:after:inset-y-0 coarse:after:content-['']",
          "focus-visible:bg-art focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden",
          (header.column.getIsResizing() || open) && "bg-art opacity-100"
        )}
      />
      <PopoverContent
        anchor={separatorRef}
        align="end"
        className="w-auto gap-2 p-2"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 text-small">
          <span className="font-medium text-ink">{label}</span>
          <span className="font-mono text-ink-soft tabular-nums">
            {currentSize}px
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Narrow ${label} column`}
            disabled={currentSize <= minSize}
            onClick={() => onSetSize(clampSize(currentSize - RESIZE_STEP_PX))}
          >
            Narrow
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Widen ${label} column`}
            disabled={currentSize >= maxSize}
            onClick={() => onSetSize(clampSize(currentSize + RESIZE_STEP_PX))}
          >
            Widen
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Reset ${label} column width`}
            disabled={!isCustomSized}
            onClick={onResetSize}
          >
            Reset
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Desktop spreadsheet grid: owns `useCellGrid`, column resize handles,
 * container width measurement, and `GridSections`. Split behind `next/dynamic`
 * in `Grid.tsx` so mobile list loads never fetch or execute desktop grid code.
 */
export function GridTable<TData extends RowData, TChild = never>(): ReactNode {
  const {
    table,
    data,
    editableCells,
    selectableColumnIds,
    canSave,
    handleCellSave,
    scrollToIndex,
    ensureLoaded,
    loaded,
    focusInGrid,
    openCellRef,
    gridRef,
    gridHandlers,
    rowActions,
    pinnedColumnId,
    sections,
    totalRows,
    defaultSort,
    rowsStale,
    urlState,
  } = useDataTable<TData, TChild>();

  const tableId = useId();
  const cellGrid = useCellGrid({
    table,
    data,
    editableCells,
    selectableColumnIds,
    gridRef,
    tableId,
    canSave,
    saveCell: handleCellSave,
    scrollToIndex,
    ensureLoaded,
    loaded,
    focusInGrid,
  });

  useEffect(() => {
    openCellRef.current = cellGrid.config.openCell;
    return () => {
      openCellRef.current = null;
    };
  }, [openCellRef, cellGrid.config.openCell]);

  // Measure the scroll container so the pinned identity column (`title`/`name`)
  // always receives at least its explicit `header.getSize()` under CSS
  // `table-layout: fixed` and absorbs any surplus width when the viewport is
  // wider than the sum of all columns.
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    return observeDebouncedResize(
      el,
      ({ width }) => setContainerWidth(Math.floor(width)),
      {
        measure: (target) => ({
          width: target.clientWidth,
          height: target.clientHeight,
        }),
        emitZeroInitial: true,
      }
    );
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
    <CellGridProvider config={cellGrid.config} state={cellGrid.state}>
      <div
        ref={gridRef}
        onKeyDown={cellGrid.config.onKeyDown}
        onPaste={cellGrid.config.onPaste}
        {...gridHandlers}
      >
        {/* One description for every editable cell to point at, rather
            than the same sentence repeated inside each of them. */}
        <span id={cellGrid.config.editHintId} className="sr-only">
          Press Enter to edit
        </span>
        <Table
          variant="entity"
          role="grid"
          aria-rowcount={bodyRowCount + 1}
          className="table-fixed"
          style={tableStyle}
        >
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} role="row" aria-rowindex={1}>
                {headerGroup.headers.map((header) => {
                  const canSort =
                    !header.isPlaceholder && header.column.getCanSort();
                  const sorted = shownSort(
                    header.column,
                    urlState.state.sorting.length > 0,
                    defaultSort
                  );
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
                      sort={canSort ? sorted : undefined}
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
                        header.column.id === pinnedColumnId
                          ? "pinned"
                          : undefined
                      }
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          title={headerTitle}
                          className="max-w-full"
                          onClick={(event) =>
                            // Shift adds a column to the sort, as TanStack's
                            // own handler reads it.
                            event.shiftKey
                              ? header.column.toggleSorting(undefined, true)
                              : toggleShownSort(header.column, defaultSort)
                          }
                        >
                          <span className="truncate">
                            <table.FlexRender header={header} />
                          </span>
                          {!hideSortIndicator && (
                            <Icon aria-hidden="true" className="shrink-0" />
                          )}
                        </Button>
                      ) : (
                        <span className="block truncate" title={headerTitle}>
                          <table.FlexRender header={header} />
                        </span>
                      )}
                      {header.column.getCanResize() && (
                        <ColumnResizeHandle
                          header={header}
                          isCustomSized={columnSizing[header.column.id] != null}
                          onSetSize={(width) =>
                            table.setColumnSizing((prev) => ({
                              ...prev,
                              [header.column.id]: width,
                            }))
                          }
                          onResetSize={() =>
                            table.setColumnSizing((prev) => {
                              if (!(header.column.id in prev)) return prev;
                              const next = { ...prev };
                              delete next[header.column.id];
                              return next;
                            })
                          }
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
          <TableBody
            aria-busy={rowsStale || undefined}
            className={cn("motion-reveal", rowsStale && "opacity-50")}
          >
            <GridSections<TData, TChild> />
          </TableBody>
        </Table>
      </div>
    </CellGridProvider>
  );
}
