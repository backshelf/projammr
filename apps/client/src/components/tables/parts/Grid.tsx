"use client";

import type { RowData } from "@tanstack/react-table";
import { Button } from "@workspace/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@workspace/ui/components/empty";
import dynamic from "next/dynamic";
import type { ComponentType, ReactNode } from "react";

import { useDataTable } from "../data-table-context";
import { Draft } from "./Draft";

// Split the desktop spreadsheet grid (`GridTable`, `ColumnResizeHandle`,
// `GridSections`, `useCellGrid`, `EditableCell`) into an async chunk so mobile
// list loads never fetch or hydrate desktop table code. `ssr: true` keeps full
// server-rendered table markup on desktop requests.
const DynamicGridTable = dynamic(
  () => import("./GridTable").then((m) => m.GridTable as ComponentType),
  { ssr: true }
);

// Dragging rows pulls in `@dnd-kit/*`, which only a reorderable table uses.
const DynamicRowReorder = dynamic(
  () =>
    import("./RowReorder").then(
      (m) => m.RowReorder as ComponentType<{ children: ReactNode }>
    ),
  { ssr: true }
);

/**
 * Resolves the lazy grid chunks ahead of synchronous unit tests so
 * `render()` and `renderToStaticMarkup()` exercise the real dynamic wrappers
 * without suspending.
 */
export function preloadGridTable(): Promise<unknown> {
  return Promise.all(
    [DynamicGridTable, DynamicRowReorder].map((lazy) =>
      (
        lazy as unknown as {
          render?: { preload?: () => Promise<unknown> };
        }
      ).render?.preload?.()
    )
  );
}

/**
 * The grid tier of the table: mounts the lazy desktop `GridTable` when the
 * active viewport tier is desktop (or when the table has no card tier),
 * followed by the draft toggle and the shared empty state, which tells a table
 * with no rows apart from a search or filter that leaves none.
 */
export function Grid<TData extends RowData, TChild = never>(): ReactNode {
  const {
    hasCardTier,
    showCards,
    hasRows,
    emptyText,
    emptyDescription,
    noMatchText,
    reorder,
    urlState,
  } = useDataTable<TData, TChild>();
  const { globalFilter, columnFilters } = urlState.state;
  const searching = globalFilter !== "";
  const filtering = Object.keys(columnFilters).length > 0;
  const mountGrid = !hasCardTier || !showCards;
  const grid = reorder ? (
    <DynamicRowReorder>
      <DynamicGridTable />
    </DynamicRowReorder>
  ) : (
    <DynamicGridTable />
  );

  return (
    <>
      {mountGrid &&
        (hasCardTier ? <div className="hidden md:block">{grid}</div> : grid)}

      <Draft<TData, TChild> />

      {!hasRows && (
        <div className="sticky left-0 w-full">
          <Empty className="border-0 py-10">
            <EmptyHeader>
              <EmptyTitle>
                {searching || filtering ? noMatchText : emptyText}
              </EmptyTitle>
              {!searching && !filtering && emptyDescription && (
                <EmptyDescription>{emptyDescription}</EmptyDescription>
              )}
            </EmptyHeader>
            {(searching || filtering) && (
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={urlState.clearFilters}
                >
                  {!filtering
                    ? "Clear search"
                    : searching
                      ? "Clear search and filters"
                      : "Clear filters"}
                </Button>
              </EmptyContent>
            )}
          </Empty>
        </div>
      )}
    </>
  );
}
