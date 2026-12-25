"use client";

import { ArrowDown, ArrowsUpDown, ArrowUp } from "@backshelf/icons";
import type { RowData } from "@tanstack/react-table";
import { Button } from "@workspace/ui/components/button";
import { Popover, PopoverContent } from "@workspace/ui/components/popover";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table";
import { useCanvasRoot } from "@workspace/ui/components/layout/scroll-root";
import { observeDebouncedResize } from "@workspace/ui/lib/resize-observer";
import { dataTableDefaultColumn } from "@workspace/ui/lib/table-config";
import { cn } from "@workspace/ui/lib/utils";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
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
import { GRID_PINNED_CELL } from "../pinned-cell";
import { shownSort, toggleShownSort } from "../shown-sort";
import { useCellGrid } from "../use-cell-grid";
import { CellGridProvider } from "./cell-grid-context";
import { MORE_COLUMNS_FADE } from "./GridRow";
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
 * Keeps the head and the body, which scroll sideways in wrappers of their own,
 * at one offset, whichever of them moved: the body by hand, the head when focus
 * reaches a column that is off-screen. Marks `gridRef` while columns lie past
 * its right edge, and once some have gone beneath the pinned ones.
 */
function useSidewaysScroll(
  gridRef: RefObject<HTMLDivElement | null>,
  tableWidth: number,
  containerWidth: number
) {
  const headRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const grid = gridRef.current;
    const head = headRef.current;
    const body = bodyRef.current;
    if (!grid || !head || !body) return;

    const follow = (from: HTMLElement, to: HTMLElement) => () => {
      if (to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
      grid.toggleAttribute(
        "data-more-columns",
        tableWidth - containerWidth - from.scrollLeft > 1
      );
      grid.toggleAttribute("data-scrolled-columns", from.scrollLeft > 0);
    };
    const fromBody = follow(body, head);
    const fromHead = follow(head, body);
    fromBody();
    body.addEventListener("scroll", fromBody, { passive: true });
    head.addEventListener("scroll", fromHead, { passive: true });
    return () => {
      body.removeEventListener("scroll", fromBody);
      head.removeEventListener("scroll", fromHead);
    };
  }, [gridRef, tableWidth, containerWidth]);

  return { headRef, bodyRef };
}

/**
 * Marks the table's root (`data-head-pinned`) while its toolbar and head are
 * held at the top of the page with rows passing beneath them, which is when
 * the two need a solid ground.
 */
function usePinnedHead(gridRef: RefObject<HTMLDivElement | null>) {
  const canvasRoot = useCanvasRoot();

  useEffect(() => {
    const root = gridRef.current?.closest<HTMLElement>(
      "[data-slot=data-table]"
    );
    const toolbar = root?.querySelector("[data-slot=table-toolbar]");
    if (!root || !toolbar || typeof IntersectionObserver === "undefined") {
      return;
    }
    // The root is measured a pixel short at the top, so a toolbar held at the
    // very edge is always cut by it and one at rest never is.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.rootBounds) return;
        root.toggleAttribute(
          "data-head-pinned",
          entry.boundingClientRect.top < entry.rootBounds.top
        );
      },
      {
        root: canvasRoot?.current ?? null,
        rootMargin: "-1px 0px 0px 0px",
        threshold: [0, 1],
      }
    );
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [gridRef, canvasRoot]);
}

/**
 * Desktop spreadsheet grid: owns `useCellGrid`, column resize handles,
 * container width measurement, and `GridSections`. The head is a table of its
 * own above the body's: the wrapper a table scrolls sideways in is also what
 * its cells stick to, so a head inside the body's could never stay put while
 * the page scrolls. To assistive technology the two are one grid. Split behind `next/dynamic`
 * in `Grid.tsx` so mobile list loads never fetch or execute desktop grid code.
 */
export function GridTable<TData extends RowData, TChild = never>(): ReactNode {
  const {
    table,
    data,
    editableCells,
    titleEditColumnId,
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
    titleColumnId: titleEditColumnId,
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

  // The toolbar pins to the top of the page and the head pins beneath it, so
  // the head needs the height the toolbar's row of filters has wrapped to.
  useEffect(() => {
    const root = gridRef.current?.closest<HTMLElement>(
      "[data-slot=data-table]"
    );
    const toolbar = root?.querySelector("[data-slot=table-toolbar]");
    if (!root || !toolbar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const height = Math.floor(toolbar.getBoundingClientRect().height);
      root.style.setProperty("--table-toolbar-h", `${height}px`);
    });
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [gridRef]);

  usePinnedHead(gridRef);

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

  const { headRef, bodyRef } = useSidewaysScroll(
    gridRef,
    tableWidth,
    containerWidth
  );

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
        className="group/grid"
      >
        {/* One description for every editable cell to point at, rather
            than the same sentence repeated inside each of them. */}
        <span id={cellGrid.config.editHintId} className="sr-only">
          Press Enter to edit
        </span>
        <div role="grid" aria-rowcount={bodyRowCount + 1}>
          <Table
            variant="entity"
            role="presentation"
            containerRef={headRef}
            containerClassName="sticky top-(--table-toolbar-h,0px) z-5 overflow-x-hidden border-b-0 [&_th]:bg-transparent group-data-scrolled-columns/grid:[&_[data-slot=pinned]]:bg-paper group-data-head-pinned/data-table:[&_th]:bg-paper"
            className="table-fixed"
            style={tableStyle}
          >
            <TableHeader role="rowgroup">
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
                            cn(GRID_PINNED_CELL, "z-3")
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
                            isCustomSized={
                              columnSizing[header.column.id] != null
                            }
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
                      className={cn(
                        "sticky right-0 z-4 w-0 p-0",
                        MORE_COLUMNS_FADE
                      )}
                      style={{ width: 0, padding: 0 }}
                    >
                      <span className="sr-only">Row actions</span>
                    </TableHead>
                  )}
                </TableRow>
              ))}
            </TableHeader>
          </Table>
          <Table
            variant="entity"
            role="presentation"
            containerRef={bodyRef}
            // Rows, cells and their controls stop short of the pinned toolbar
            // and head when the keyboard scrolls them into view. A hovered row
            // is tinted as a whole, so only a cell with columns beneath it
            // needs a tint that is solid.
            containerClassName="isolate border-t-0 [&_tbody_tr:hover_td]:bg-transparent [&_tbody_tr:hover_[data-slot=pinned]]:bg-transparent group-data-scrolled-columns/grid:[&_tbody_tr:hover_[data-slot=pinned]]:bg-[color-mix(in_oklab,var(--ink)_4%,var(--paper))] [&_:is(tr,td,a,button,input)]:scroll-mt-[calc(var(--table-toolbar-h,0px)+3rem)]"
            className="table-fixed"
            style={tableStyle}
          >
            {/* A windowed body's first row is a spacer across every column, so
              the widths cannot come from the row itself. */}
            <colgroup>
              {visibleLeafColumns.map((column, index) => (
                <col
                  key={column.id}
                  style={{ width: `var(--col-${index}-size)` }}
                />
              ))}
              {rowActions && <col style={{ width: 0 }} />}
            </colgroup>
            <TableBody
              role="rowgroup"
              aria-busy={rowsStale || undefined}
              className={cn("motion-reveal", rowsStale && "opacity-50")}
            >
              <GridSections<TData, TChild> />
            </TableBody>
          </Table>
        </div>
      </div>
    </CellGridProvider>
  );
}
