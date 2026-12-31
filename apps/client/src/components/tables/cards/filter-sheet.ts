import { filterValue } from "../filter-controls";
import { columnLabel, type LabelledColumn } from "../column-label";
import type { FilterColumnConfig } from "../generic-table-types";
import {
  type DefaultSort,
  shownSort,
  type SortedColumn,
  toggleShownSort,
} from "../shown-sort";
import type { ColumnFilterState } from "../use-table-url-state";

/**
 * How many of a table's server-side filters currently have a value set. Drives
 * the badge on the phone toolbar's button.
 */
export function activeFilterCount(
  columnFilters: ColumnFilterState,
  filterColumns: FilterColumnConfig[] | undefined
): number {
  if (!filterColumns) return 0;
  return filterColumns.filter((fc) => filterValue(fc, columnFilters) !== null)
    .length;
}

/** What the phone toolbar's button and the sheet it opens are both called. */
export function filterSheetLabel(
  filterColumns: FilterColumnConfig[] | undefined
): string {
  return filterColumns?.length ? "Filter & sort" : "Sort";
}

/** The slice of a TanStack leaf column the sheet's Sort section needs. */
export type SortableColumn = LabelledColumn & SortedColumn;

export type SortRow = {
  id: string;
  label: string;
  direction: false | "asc" | "desc";
  /** Cycles the column asc → desc → none, through the column's own API. */
  toggle: () => void;
};

/** The orders people reach for, first in the list whatever the table's own
 *  column order: the latest activity, the name, the status. */
const LEADING_SORTS = ["lastActivityAt", "title", "name", "status"];

const sortPlace = (id: string) => {
  const place = LEADING_SORTS.indexOf(id);
  return place === -1 ? LEADING_SORTS.length : place;
};

/**
 * Sortable columns as sheet rows, {@link LEADING_SORTS} on top: the column's
 * own name, its current direction, and a toggle that delegates to the column
 * itself rather than reimplementing TanStack's own asc/desc/none cycle.
 */
export function sortRowsFrom(
  columns: SortableColumn[],
  defaultSort?: DefaultSort
): SortRow[] {
  const sorted = columns.some((column) => column.getIsSorted() !== false);
  return columns
    .toSorted((a, b) => sortPlace(a.id) - sortPlace(b.id))
    .map((column) => ({
      id: column.id,
      label: columnLabel(column),
      direction: shownSort(column, sorted, defaultSort),
      toggle: () => toggleShownSort(column, defaultSort),
    }));
}
